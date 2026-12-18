<?php
// Cifrario - regole del gioco e salvataggio delle partite.
// Compatibile con PHP 7.4 e successivi (serve l'estensione mbstring).

$CONFIG = require __DIR__ . '/config.php';
define('DATA_DIR', rtrim($CONFIG['cartella_dati'], '/\\'));
define('ONLINE_SECONDS', 7); // un giocatore è "collegato" se ha contattato il server negli ultimi secondi

class GameError extends Exception {}
function fail($msg) { throw new GameError($msg); }

// ------------------------------------------------------------------ utilità
function now() { return microtime(true); }
function rid($n = 16) { return bin2hex(random_bytes($n)); }
function shuffle_secure(array $a) {
    for ($i = count($a) - 1; $i > 0; $i--) { $j = random_int(0, $i); $t = $a[$i]; $a[$i] = $a[$j]; $a[$j] = $t; }
    return $a;
}
function random_code() { return array_slice(shuffle_secure([1, 2, 3, 4]), 0, 3); }
function norm_word($s) {
    $s = mb_strtolower((string)$s, 'UTF-8');
    $s = strtr($s, [
        'à' => 'a', 'á' => 'a', 'â' => 'a', 'ä' => 'a', 'è' => 'e', 'é' => 'e', 'ê' => 'e', 'ë' => 'e',
        'ì' => 'i', 'í' => 'i', 'î' => 'i', 'ï' => 'i', 'ò' => 'o', 'ó' => 'o', 'ô' => 'o', 'ö' => 'o',
        'ù' => 'u', 'ú' => 'u', 'û' => 'u', 'ü' => 'u', 'ç' => 'c', 'ñ' => 'n',
    ]);
    return preg_replace('/[^a-z0-9]/', '', $s);
}
function clean_text($s, $max) {
    $s = (string)(preg_replace('/\s+/u', ' ', (string)$s) ?? '');
    return mb_substr(trim($s), 0, $max, 'UTF-8');
}
function same_code($a, $b) {
    if (count($a) !== 3) return false;
    for ($i = 0; $i < 3; $i++) if ((int)$a[$i] !== (int)$b[$i]) return false;
    return true;
}
function valid_code($a) {
    if (!is_array($a) || count($a) !== 3) return false;
    foreach ($a as $x) if (!in_array($x, [1, 2, 3, 4], true)) return false;
    return count(array_unique($a)) === 3;
}
function parse_words($text) {
    $seen = []; $out = [];
    foreach (preg_split('/[\n,;]+/', (string)$text) as $raw) {
        $w = clean_text($raw, 30); $k = norm_word($w);
        if ($k === '' || isset($seen[$k])) continue;
        $seen[$k] = true; $out[] = $w;
        if (count($out) >= 1000) break;
    }
    return $out;
}
function default_words() {
    static $w = null;
    if ($w === null) $w = require __DIR__ . '/parole.php';
    return $w;
}
function is_team($t) { return $t === 0 || $t === 1; }

// ------------------------------------------------------------------ salvataggio
function ensure_data_dir() {
    if (!is_dir(DATA_DIR) && !@mkdir(DATA_DIR, 0775, true)) fail('Non riesco a creare la cartella dei dati: controlla i permessi.');
    if (!is_writable(DATA_DIR)) fail('La cartella dei dati non è scrivibile da PHP: controlla i permessi.');
}
function game_path($code) { return DATA_DIR . '/partita_' . $code . '.json'; }
function valid_game_code($code) { return is_string($code) && preg_match('/^[A-Z0-9]{5}$/', $code); }

// Apre la partita con un blocco esclusivo, esegue $fn e salva se qualcosa è cambiato.
function with_game($code, callable $fn) {
    if (!valid_game_code($code) || !file_exists(game_path($code))) fail('Partita non trovata.');
    $fh = @fopen(game_path($code), 'c+');
    if (!$fh) fail('Partita non trovata.');
    flock($fh, LOCK_EX);
    try {
        $raw = stream_get_contents($fh);
        $g = json_decode($raw, true);
        if (!is_array($g)) fail('Partita non trovata.');
        $before = $raw;
        $result = $fn($g);
        $after = json_encode($g, JSON_UNESCAPED_UNICODE);
        if ($after !== $before) {
            $g['touchedAt'] = time();
            $after = json_encode($g, JSON_UNESCAPED_UNICODE);
            ftruncate($fh, 0); rewind($fh); fwrite($fh, $after); fflush($fh);
        }
        return $result;
    } finally {
        flock($fh, LOCK_UN); fclose($fh);
    }
}

function read_game($code) {
    if (!valid_game_code($code)) return null;
    $fh = @fopen(game_path($code), 'r');
    if (!$fh) return null;
    flock($fh, LOCK_SH);
    $g = json_decode(stream_get_contents($fh), true);
    flock($fh, LOCK_UN); fclose($fh);
    return is_array($g) ? $g : null;
}

function cleanup_old_games() {
    global $CONFIG;
    $limit = time() - 3600 * max(1, (int)$CONFIG['ore_conservazione']);
    foreach (glob(DATA_DIR . '/partita_*.json') ?: [] as $f) {
        if (@filemtime($f) < $limit) @unlink($f);
    }
}

// ------------------------------------------------------------------ partita
function apply_settings(array $s, array $o) {
    if (isset($o['maxRounds'])) $s['maxRounds'] = min(12, max(3, ((int)$o['maxRounds']) ?: 8));
    if (isset($o['allowTeamChoice'])) $s['allowTeamChoice'] = (bool)$o['allowTeamChoice'];
    if (isset($o['wordMode']) && in_array($o['wordMode'], ['default', 'custom', 'mixed'], true)) $s['wordMode'] = $o['wordMode'];
    if (isset($o['customWords'])) $s['customWords'] = parse_words($o['customWords']);
    return $s;
}
function new_team($name) { return ['name' => $name, 'words' => [], 'interceptions' => 0, 'miscomms' => 0, 'encCount' => 0]; }

function create_game(array $opts) {
    ensure_data_dir();
    cleanup_old_games();
    $A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    do {
        $code = '';
        for ($i = 0; $i < 5; $i++) $code .= $A[random_int(0, strlen($A) - 1)];
    } while (file_exists(game_path($code)));
    $g = [
        'code' => $code, 'createdAt' => time(), 'touchedAt' => time(),
        'settings' => apply_settings(['maxRounds' => 8, 'allowTeamChoice' => true, 'wordMode' => 'default', 'customWords' => []], $opts),
        'phase' => 'lobby', 'round' => 0, 'players' => [], 'seq' => 0,
        'teams' => [new_team(clean_text($opts['team0'] ?? '', 20) ?: 'Arancio'), new_team(clean_text($opts['team1'] ?? '', 20) ?: 'Blu')],
        'cur' => null, 'history' => [], 'ready' => [], 'chat' => [[], []],
        'result' => null, 'tiebreak' => null, 'pending' => null, 'kicked' => [],
    ];
    if (file_put_contents(game_path($code), json_encode($g, JSON_UNESCAPED_UNICODE), LOCK_EX) === false) fail('Non riesco a salvare la partita.');
    return $code;
}

function rename_team(array &$g, $t, $raw) {
    $name = clean_text($raw, 20);
    if (!is_team($t) || $name === '') fail('Scrivi un nome per la squadra.');
    if (norm_word($name) === norm_word($g['teams'][1 - $t]['name'])) fail("L'altra squadra ha già questo nome.");
    $g['teams'][$t]['name'] = $name;
}

function sorted_players(array $g) {
    $list = array_values($g['players']);
    usort($list, function ($a, $b) { return $a['seq'] - $b['seq']; });
    return $list;
}
function members(array $g, $t) {
    return array_values(array_filter(sorted_players($g), function ($p) use ($t) { return $p['team'] === $t; }));
}
function is_connected(array $g, $pid) {
    return isset($g['players'][$pid]) && now() - ($g['players'][$pid]['seen'] ?? 0) < ONLINE_SECONDS;
}

function word_pool(array $g) {
    $s = $g['settings'];
    if ($s['wordMode'] === 'custom') return $s['customWords'];
    if ($s['wordMode'] === 'mixed') return parse_words(implode("\n", array_merge(default_words(), $s['customWords'])));
    return default_words();
}

function reset_to_lobby(array &$g) {
    $g['phase'] = 'lobby'; $g['round'] = 0; $g['cur'] = null; $g['history'] = []; $g['ready'] = [];
    $g['result'] = null; $g['tiebreak'] = null; $g['pending'] = null;
    foreach ($g['teams'] as $i => $tm) $g['teams'][$i] = array_merge($tm, ['words' => [], 'interceptions' => 0, 'miscomms' => 0, 'encCount' => 0]);
}

function start_game(array &$g) {
    if ($g['phase'] !== 'lobby') fail('La partita è già iniziata.');
    // chi non ha scelto una squadra va nella squadra meno numerosa
    foreach (sorted_players($g) as $p) {
        if ($p['team'] === null) $g['players'][$p['id']]['team'] = count(members($g, 0)) <= count(members($g, 1)) ? 0 : 1;
    }
    if (count(members($g, 0)) < 2 || count(members($g, 1)) < 2) fail('Servono almeno 2 giocatori per squadra.');
    $pool = word_pool($g);
    if (count($pool) < 8) fail('Il banco di parole deve contenere almeno 8 parole.');
    $picked = array_slice(shuffle_secure($pool), 0, 8);
    $g['teams'][0]['words'] = array_slice($picked, 0, 4);
    $g['teams'][1]['words'] = array_slice($picked, 4, 4);
    foreach ([0, 1] as $t) $g['teams'][$t] = array_merge($g['teams'][$t], ['interceptions' => 0, 'miscomms' => 0, 'encCount' => 0]);
    $g['history'] = []; $g['result'] = null; $g['tiebreak'] = null; $g['pending'] = null; $g['round'] = 0;
    start_round($g);
}

function start_round(array &$g) {
    $g['round']++;
    $g['ready'] = [];
    $enc = [];
    foreach ([0, 1] as $t) {
        $m = members($g, $t);
        if (!$m) { $enc[] = null; continue; }
        $p = $m[$g['teams'][$t]['encCount'] % count($m)];
        $g['teams'][$t]['encCount']++;
        $enc[] = $p['id'];
    }
    $g['cur'] = [
        'encryptors' => $enc, 'codes' => [random_code(), random_code()], 'clues' => [null, null],
        'drafts' => ['own' => [[0, 0, 0], [0, 0, 0]], 'intercept' => [[0, 0, 0], [0, 0, 0]]],
        'locked' => ['own' => [false, false], 'intercept' => [false, false]],
        'lockedBy' => ['own' => [null, null], 'intercept' => [null, null]],
    ];
    $g['phase'] = 'clues';
}

function maybe_reveal(array &$g) {
    $L = $g['cur']['locked'];
    if ($L['own'][0] && $L['own'][1] && ($g['round'] < 2 || ($L['intercept'][0] && $L['intercept'][1]))) reveal($g);
}

function reveal(array &$g) {
    $c = $g['cur'];
    $entry = ['round' => $g['round'], 'teams' => []];
    foreach ([0, 1] as $t) {
        $o = 1 - $t;
        $ownOk = same_code($c['drafts']['own'][$t], $c['codes'][$t]);
        $tried = $g['round'] >= 2;
        $intercepted = $tried && same_code($c['drafts']['intercept'][$o], $c['codes'][$t]);
        if (!$ownOk) $g['teams'][$t]['miscomms']++;
        if ($intercepted) $g['teams'][$o]['interceptions']++;
        $enc = $g['players'][$c['encryptors'][$t]] ?? null;
        $entry['teams'][$t] = [
            'encryptorName' => $enc ? $enc['name'] : '—', 'clues' => $c['clues'][$t], 'code' => $c['codes'][$t],
            'ownGuess' => $c['drafts']['own'][$t], 'ownOk' => $ownOk,
            'interceptGuess' => $tried ? $c['drafts']['intercept'][$o] : null, 'intercepted' => $intercepted,
        ];
    }
    $g['history'][] = $entry;
    $g['cur'] = null;
    $g['phase'] = 'reveal';
    check_end($g);
}

function check_end(array &$g) {
    $a = $g['teams'][0]; $b = $g['teams'][1];
    $w0 = $a['interceptions'] >= 2 || $b['miscomms'] >= 2;
    $w1 = $b['interceptions'] >= 2 || $a['miscomms'] >= 2;
    $last = $g['round'] >= $g['settings']['maxRounds'];
    if (!$w0 && !$w1 && !$last) return;
    $why = function ($t) use ($g) {
        $me = $g['teams'][$t]; $other = $g['teams'][1 - $t]; $r = [];
        if ($me['interceptions'] >= 2) $r[] = $me['name'] . ' ha intercettato 2 codici';
        if ($other['miscomms'] >= 2) $r[] = $other['name'] . ' ha accumulato 2 incomprensioni';
        return implode(' e ', $r);
    };
    if ($w0 !== $w1) { $win = $w0 ? 0 : 1; $g['pending'] = ['winner' => $win, 'reason' => $why($win) . '.']; return; }
    $s0 = $a['interceptions'] - $a['miscomms']; $s1 = $b['interceptions'] - $b['miscomms'];
    $prefix = ($last && !$w0) ? 'Ultimo round giocato. ' : 'Condizioni di fine raggiunte da entrambe le squadre. ';
    $score = "Punteggio (intercettazioni − incomprensioni): {$a['name']} $s0, {$b['name']} $s1.";
    if ($s0 !== $s1) { $g['pending'] = ['winner' => $s0 > $s1 ? 0 : 1, 'reason' => $prefix . $score]; return; }
    $g['pending'] = ['tiebreak' => true, 'reason' => $prefix . $score . ' Parità: si va allo spareggio!'];
}

// dopo i risultati di un round: round successivo oppure fine partita/spareggio
function advance(array &$g) {
    $p = $g['pending']; $g['pending'] = null;
    if (!$p) { start_round($g); return; }
    $g['ready'] = [];
    if (!empty($p['tiebreak'])) {
        $g['phase'] = 'tiebreak';
        $g['tiebreak'] = ['guesses' => [null, null], 'correct' => [null, null], 'reason' => $p['reason']];
    } else finish($g, $p['winner'], $p['reason']);
}

function finish(array &$g, $winner, $reason) {
    $g['phase'] = 'ended';
    $g['result'] = ['winner' => $winner, 'reason' => $reason];
}

function evaluate_tiebreak(array &$g) {
    foreach ([0, 1] as $t) {
        if ($g['tiebreak']['correct'][$t] === null) {
            $words = $g['teams'][1 - $t]['words'];
            $g['tiebreak']['correct'][$t] = array_map(function ($w, $i) use ($words) {
                return norm_word($w) !== '' && norm_word($w) === norm_word($words[$i]);
            }, $g['tiebreak']['guesses'][$t], [0, 1, 2, 3]);
        }
    }
    $n = array_map(function ($arr) { return count(array_filter($arr)); }, $g['tiebreak']['correct']);
    $base = "Spareggio: {$g['teams'][0]['name']} ha indovinato {$n[0]} parole avversarie, {$g['teams'][1]['name']} {$n[1]}.";
    if ($n[0] === $n[1]) finish($g, null, $base . ' Pareggio!');
    else finish($g, $n[0] > $n[1] ? 0 : 1, $base);
    $g['result']['tiebreak'] = true;
}

// ------------------------------------------------------------------ viste
function game_view(array $g, $pid, $isMaster) {
    $me = $pid ? ($g['players'][$pid] ?? null) : null;
    $myTeam = $me ? $me['team'] : null;
    $ended = $g['phase'] === 'ended';
    $canSee = function ($t) use ($isMaster, $ended, $myTeam) { return $isMaster || $ended || $myTeam === $t; };
    $mine = function ($t) use ($isMaster, $myTeam) { return $isMaster || $myTeam === $t; };

    $players = array_map(function ($p) use ($g) {
        return ['id' => $p['id'], 'name' => $p['name'], 'team' => $p['team'],
            'connected' => is_connected($g, $p['id']), 'ready' => in_array($p['id'], $g['ready'], true)];
    }, sorted_players($g));

    $teams = [];
    foreach ($g['teams'] as $t => $tm) {
        $teams[] = ['name' => $tm['name'], 'words' => ($canSee($t) && $tm['words']) ? $tm['words'] : null,
            'interceptions' => $tm['interceptions'], 'miscomms' => $tm['miscomms']];
    }
    $v = [
        'code' => $g['code'], 'phase' => $g['phase'], 'round' => $g['round'], 'maxRounds' => $g['settings']['maxRounds'],
        'settings' => $isMaster
            ? array_merge($g['settings'], ['customWords' => implode("\n", $g['settings']['customWords']), 'defaultCount' => count(default_words())])
            : ['allowTeamChoice' => $g['settings']['allowTeamChoice']],
        'me' => $me ? ['id' => $me['id'], 'name' => $me['name'], 'team' => $me['team']] : null,
        'players' => $players, 'teams' => $teams, 'history' => $g['history'],
        'result' => $g['result'], 'gameOver' => !empty($g['pending']),
        'cur' => null, 'tiebreak' => null,
    ];
    if ($isMaster) $v['chats'] = $g['chat'];
    else $v['chat'] = $myTeam === null ? [] : $g['chat'][$myTeam];

    if ($g['cur']) {
        $c = $g['cur']; $guessing = $g['phase'] === 'guess';
        $cur = ['encryptors' => $c['encryptors'], 'cluesSubmitted' => [], 'clues' => [], 'codes' => [],
            'drafts' => ['own' => [], 'intercept' => []], 'locked' => $c['locked'], 'lockedBy' => $c['lockedBy'],
            'interceptActive' => $g['round'] >= 2];
        foreach ([0, 1] as $t) {
            $cur['cluesSubmitted'][] = $c['clues'][$t] !== null;
            $cur['clues'][] = ($c['clues'][$t] && ($guessing || $mine($t))) ? $c['clues'][$t] : null;
            $cur['codes'][] = ($isMaster || ($pid && $c['encryptors'][$t] === $pid)) ? $c['codes'][$t] : null;
            $cur['drafts']['own'][] = $mine($t) ? $c['drafts']['own'][$t] : null;
            $cur['drafts']['intercept'][] = $mine($t) ? $c['drafts']['intercept'][$t] : null;
        }
        $v['cur'] = $cur;
    }
    if ($g['tiebreak']) {
        $tb = $g['tiebreak'];
        $v['tiebreak'] = [
            'reason' => $tb['reason'],
            'locked' => [$tb['guesses'][0] !== null, $tb['guesses'][1] !== null],
            'guesses' => [($isMaster || $ended || $myTeam === 0) ? $tb['guesses'][0] : null, ($isMaster || $ended || $myTeam === 1) ? $tb['guesses'][1] : null],
            'correct' => $tb['correct'],
        ];
    }
    return $v;
}

function games_summary() {
    $out = [];
    foreach (glob(DATA_DIR . '/partita_*.json') ?: [] as $f) {
        $g = json_decode((string)@file_get_contents($f), true);
        if (!is_array($g)) continue;
        $online = 0;
        foreach ($g['players'] as $id => $p) if (is_connected($g, $id)) $online++;
        $out[] = ['code' => $g['code'], 'phase' => $g['phase'], 'round' => $g['round'], 'players' => count($g['players']),
            'online' => $online, 'createdAt' => $g['createdAt']];
    }
    usort($out, function ($a, $b) { return $b['createdAt'] - $a['createdAt']; });
    return $out;
}

// indirizzo da comunicare ai giocatori (se il master usa "localhost", prova a ricavare l'IP di rete)
function player_urls() {
    $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
    $host = $_SERVER['HTTP_HOST'] ?? 'localhost';
    $dir = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/')), '/');
    $name = preg_replace('/:\d+$/', '', $host);
    $port = preg_match('/:(\d+)$/', $host, $m) ? ':' . $m[1] : '';
    if (in_array($name, ['localhost', '127.0.0.1', '[::1]'], true)) {
        $ip = gethostbyname(gethostname());
        if ($ip && strpos($ip, '127.') !== 0) $host = $ip . $port;
    }
    return [($https ? 'https' : 'http') . '://' . $host . $dir . '/'];
}

// ------------------------------------------------------------------ autenticazione master
function master_secret() {
    global $CONFIG;
    ensure_data_dir();
    $f = DATA_DIR . '/segreto.txt';
    if (!file_exists($f)) file_put_contents($f, rid(32), LOCK_EX);
    return trim((string)file_get_contents($f)) . '|' . $CONFIG['master_password'];
}
function master_token_new() {
    $exp = time() + 12 * 3600;
    return $exp . '.' . hash_hmac('sha256', 'master|' . $exp, master_secret());
}
function master_token_ok($tok) {
    if (!is_string($tok) || !preg_match('/^(\d+)\.([0-9a-f]{64})$/', $tok, $m)) return false;
    if ((int)$m[1] < time()) return false;
    return hash_equals(hash_hmac('sha256', 'master|' . $m[1], master_secret()), $m[2]);
}

// ------------------------------------------------------------------ azioni dei giocatori
function find_player_by_token(array $g, $token) {
    foreach ($g['players'] as $id => $p) if (hash_equals($p['token'], (string)$token)) return $id;
    return null;
}
function push_chat(array &$g, $t, array $msg) {
    $msg['at'] = time();
    $g['chat'][$t][] = $msg;
    if (count($g['chat'][$t]) > 200) $g['chat'][$t] = array_slice($g['chat'][$t], -200);
}

function player_action(array &$g, $pid, array $b) {
    $me = $g['players'][$pid];
    $t = $me['team'];
    $phase = $g['phase'];
    switch ($b['action'] ?? '') {
        case 'chooseTeam':
            if ($phase !== 'lobby') fail('La partita è già iniziata.');
            if (!$g['settings']['allowTeamChoice']) fail('Le squadre le decide il master.');
            if (!is_team($b['team'] ?? null)) fail('Squadra non valida.');
            $g['players'][$pid]['team'] = $b['team'];
            break;
        case 'renameTeam':
            if ($phase !== 'lobby') fail('Il nome della squadra si sceglie prima di iniziare.');
            if ($t === null) fail('Entra prima in una squadra.');
            rename_team($g, $t, $b['name'] ?? '');
            break;
        case 'clues':
            if ($phase !== 'clues' || $t === null) fail('Non è il momento di scrivere indizi.');
            if ($g['cur']['encryptors'][$t] !== $pid) fail('Non sei il cifratore di questo round.');
            if ($g['cur']['clues'][$t]) fail('Indizi già inviati.');
            $clues = array_map(function ($x) { return clean_text($x, 40); }, array_slice(is_array($b['clues'] ?? null) ? $b['clues'] : [], 0, 3));
            if (count($clues) !== 3 || in_array('', $clues, true)) fail('Scrivi tutti e tre gli indizi.');
            $g['cur']['clues'][$t] = $clues;
            if ($g['cur']['clues'][0] && $g['cur']['clues'][1]) $g['phase'] = 'guess';
            break;
        case 'draft': {
            if ($phase !== 'guess' || $t === null) fail('Non è il momento di decifrare.');
            $kind = ($b['kind'] ?? '') === 'intercept' ? 'intercept' : 'own';
            if ($kind === 'own' && $g['cur']['encryptors'][$t] === $pid) fail('Il cifratore non può aiutare la squadra a decifrare.');
            if ($kind === 'intercept' && $g['round'] < 2) fail('Si intercetta dal secondo round.');
            if ($g['cur']['locked'][$kind][$t]) fail('Risposta già confermata.');
            $idx = (int)($b['idx'] ?? -1); $val = (int)($b['value'] ?? -1);
            if ($idx < 0 || $idx > 2 || $val < 0 || $val > 4) fail('Valore non valido.');
            $d = $g['cur']['drafts'][$kind][$t];
            if ($val) { $j = array_search($val, $d, true); if ($j !== false && $j !== $idx) $d[$j] = 0; } // ogni numero una sola volta
            $d[$idx] = $d[$idx] === $val ? 0 : $val;
            $g['cur']['drafts'][$kind][$t] = $d;
            break;
        }
        case 'lock': {
            if ($phase !== 'guess' || $t === null) fail('Non è il momento di decifrare.');
            $kind = ($b['kind'] ?? '') === 'intercept' ? 'intercept' : 'own';
            if ($kind === 'own' && $g['cur']['encryptors'][$t] === $pid) fail('Il cifratore non può confermare il codice della sua squadra.');
            if ($kind === 'intercept' && $g['round'] < 2) fail('Si intercetta dal secondo round.');
            if ($g['cur']['locked'][$kind][$t]) fail('Già confermato.');
            if (!valid_code($g['cur']['drafts'][$kind][$t])) fail('Assegna un numero diverso (1-4) a ciascuno dei tre indizi.');
            $g['cur']['locked'][$kind][$t] = true;
            $g['cur']['lockedBy'][$kind][$t] = $me['name'];
            maybe_reveal($g);
            break;
        }
        case 'ready': {
            if ($phase !== 'reveal') fail('Non è il momento.');
            if (!in_array($pid, $g['ready'], true)) $g['ready'][] = $pid;
            $all = true;
            foreach ($g['players'] as $id => $p) {
                if ($p['team'] !== null && is_connected($g, $id) && !in_array($id, $g['ready'], true)) { $all = false; break; }
            }
            if ($all) advance($g);
            break;
        }
        case 'tiebreak': {
            if ($phase !== 'tiebreak' || $t === null) fail('Non è il momento dello spareggio.');
            if ($g['tiebreak']['guesses'][$t] !== null) fail('La tua squadra ha già risposto.');
            $gs = array_map(function ($x) { return clean_text($x, 30); }, array_slice(is_array($b['guesses'] ?? null) ? $b['guesses'] : [], 0, 4));
            while (count($gs) < 4) $gs[] = '';
            $g['tiebreak']['guesses'][$t] = $gs;
            if ($g['tiebreak']['guesses'][0] !== null && $g['tiebreak']['guesses'][1] !== null) evaluate_tiebreak($g);
            break;
        }
        case 'chat': {
            if ($t === null) fail('Entra in una squadra per usare la chat.');
            $text = clean_text($b['text'] ?? '', 300);
            if ($text !== '') push_chat($g, $t, ['from' => $me['name'], 'text' => $text]);
            break;
        }
        default: fail('Azione sconosciuta.');
    }
    return [];
}

// ------------------------------------------------------------------ azioni del master
function master_action(array $b) {
    $action = $b['action'] ?? '';
    if ($action === 'create') return ['code' => create_game($b)];
    $code = strtoupper((string)($b['code'] ?? ''));
    if ($action === 'delete') {
        if (!valid_game_code($code) || !file_exists(game_path($code))) fail('Partita non trovata.');
        @unlink(game_path($code));
        return [];
    }
    return with_game($code, function (array &$g) use ($b, $action) {
        $pid = $b['playerId'] ?? null;
        $player = ($pid && isset($g['players'][$pid])) ? $g['players'][$pid] : null;
        $team = $b['team'] ?? null;
        switch ($action) {
            case 'settings':
                if ($g['phase'] !== 'lobby') fail('Le impostazioni si cambiano prima di avviare.');
                $g['settings'] = apply_settings($g['settings'], $b);
                break;
            case 'renameTeam': rename_team($g, $team, $b['name'] ?? ''); break;
            case 'moveTeam':
                if (!$player) fail('Giocatore non trovato.');
                if (!is_team($team) && $team !== null) fail('Squadra non valida.');
                if ($g['cur'] && in_array($player['id'], $g['cur']['encryptors'], true) && $player['team'] !== $team) {
                    fail('Non puoi spostare il cifratore durante il round: cambia prima il cifratore.');
                }
                $g['players'][$pid]['team'] = $team;
                break;
            case 'shuffle':
                if ($g['phase'] !== 'lobby') fail('Si mescola solo prima di iniziare.');
                foreach (shuffle_secure(array_keys($g['players'])) as $i => $id) $g['players'][$id]['team'] = $i % 2;
                break;
            case 'kick':
                if (!$player) fail('Giocatore non trovato.');
                if ($g['cur'] && in_array($pid, $g['cur']['encryptors'], true)) {
                    $tt = $player['team'];
                    $others = array_values(array_filter(members($g, $tt), function ($p) use ($pid) { return $p['id'] !== $pid; }));
                    if ($g['phase'] === 'clues' && !$g['cur']['clues'][$tt] && $others) $g['cur']['encryptors'][$tt] = $others[0]['id'];
                }
                $g['kicked'][] = $player['token'];
                $g['kicked'] = array_slice($g['kicked'], -100);
                unset($g['players'][$pid]);
                $g['ready'] = array_values(array_diff($g['ready'], [$pid]));
                break;
            case 'start': start_game($g); break;
            case 'setEncryptor':
                if ($g['phase'] !== 'clues') fail('Il cifratore si cambia durante la scrittura degli indizi.');
                if (!is_team($team) || !$player || $player['team'] !== $team) fail('Scegli un giocatore di quella squadra.');
                if ($g['cur']['clues'][$team]) fail('Questa squadra ha già inviato gli indizi.');
                $g['cur']['encryptors'][$team] = $pid;
                break;
            case 'unlock': {
                if ($g['phase'] !== 'guess') fail('Si può sbloccare solo durante la decifrazione.');
                $kind = ($b['kind'] ?? '') === 'intercept' ? 'intercept' : 'own';
                if (!is_team($team)) fail('Squadra non valida.');
                $g['cur']['locked'][$kind][$team] = false;
                $g['cur']['lockedBy'][$kind][$team] = null;
                break;
            }
            case 'next':
                if ($g['phase'] !== 'reveal') fail('Si passa al round successivo dopo i risultati.');
                advance($g);
                break;
            case 'tbToggle': {
                $idx = (int)($b['idx'] ?? -1);
                if ($g['phase'] !== 'ended' || !$g['tiebreak'] || !is_team($team) || $g['tiebreak']['correct'][$team] === null || $idx < 0 || $idx > 3) fail('Niente da correggere.');
                $g['tiebreak']['correct'][$team][$idx] = !$g['tiebreak']['correct'][$team][$idx];
                evaluate_tiebreak($g);
                break;
            }
            case 'end':
                if ($g['phase'] === 'lobby' || $g['phase'] === 'ended') fail('Nessuna partita in corso.');
                $g['cur'] = null; $g['pending'] = null;
                finish($g, null, 'Partita interrotta dal master.');
                break;
            case 'newGame': reset_to_lobby($g); break;
            case 'chat': {
                if (!is_team($team)) fail('Squadra non valida.');
                $text = clean_text($b['text'] ?? '', 300);
                if ($text !== '') push_chat($g, $team, ['from' => 'Master', 'text' => $text, 'master' => true]);
                break;
            }
            default: fail('Azione sconosciuta.');
        }
        return [];
    });
}

// ------------------------------------------------------------------ richieste
function code_from_token($token) {
    return (is_string($token) && preg_match('/^([A-Z0-9]{5})-[0-9a-f]{32}$/', $token, $m)) ? $m[1] : null;
}

function handle_api($route, array $b) {
    global $CONFIG;
    switch ($route) {
        case 'login': {
            $pw = (string)$CONFIG['master_password'];
            if ($pw === '' || $pw === 'cambiami') fail('Prima di usare il pannello master imposta una password nel file config.php.');
            if (!hash_equals($pw, (string)($b['password'] ?? ''))) fail('Password errata.');
            return ['token' => master_token_new()];
        }
        case 'join': {
            $code = strtoupper(trim((string)($b['code'] ?? '')));
            if (!valid_game_code($code) || !file_exists(game_path($code))) fail('Codice partita inesistente.');
            $name = clean_text($b['name'] ?? '', 20);
            if ($name === '') fail('Scrivi il tuo nome.');
            return with_game($code, function (array &$g) use ($name, $code) {
                $pid = null;
                foreach ($g['players'] as $id => $p) if (norm_word($p['name']) === norm_word($name) && norm_word($name) !== '') $pid = $id;
                if ($pid && is_connected($g, $pid)) fail('Questo nome è già usato da un giocatore collegato.');
                $token = $code . '-' . rid(16);
                if ($pid) {
                    // rientro di un giocatore disconnesso (ad esempio da un altro dispositivo)
                    $g['players'][$pid]['token'] = $token;
                } else {
                    if (count($g['players']) >= 40) fail('La partita è piena.');
                    $pid = 'p' . rid(5);
                    $g['players'][$pid] = ['id' => $pid, 'name' => $name, 'team' => null, 'seq' => $g['seq']++, 'token' => $token];
                }
                $g['players'][$pid]['seen'] = now();
                return ['token' => $token, 'code' => $code];
            });
        }
        case 'action': {
            $token = (string)($b['token'] ?? '');
            if (master_token_ok($token)) return master_action($b);
            $code = code_from_token($token);
            if (!$code || !file_exists(game_path($code))) fail('Sessione scaduta: rientra nella partita.');
            return with_game($code, function (array &$g) use ($token, $b) {
                $pid = find_player_by_token($g, $token);
                if (!$pid) fail(in_array($token, $g['kicked'], true) ? 'Sei stato rimosso dalla partita.' : 'Sessione scaduta: rientra nella partita.');
                $g['players'][$pid]['seen'] = now();
                return player_action($g, $pid, $b);
            });
        }
        case 'state': {
            // aggiornamento periodico: restituisce lo stato solo se è cambiato
            $token = (string)($b['t'] ?? '');
            $known = (string)($b['h'] ?? '');
            if (master_token_ok($token)) {
                $code = strtoupper((string)($b['g'] ?? ''));
                $g = $code ? read_game($code) : null;
                $data = ['kind' => 'master', 'urls' => player_urls(), 'games' => games_summary(), 'game' => $g ? game_view($g, null, true) : null];
            } else {
                $code = code_from_token($token);
                if (!$code || !file_exists(game_path($code))) return ['invalid' => true];
                $data = with_game($code, function (array &$g) use ($token) {
                    $pid = find_player_by_token($g, $token);
                    if (!$pid) return in_array($token, $g['kicked'], true) ? ['kicked' => true] : ['invalid' => true];
                    // il "visto ora" si salva solo ogni tanto, per non riscrivere il file a ogni richiesta
                    if (now() - ($g['players'][$pid]['seen'] ?? 0) > 2) $g['players'][$pid]['seen'] = now();
                    return ['kind' => 'player', 'game' => game_view($g, $pid, false)];
                });
                if (isset($data['kicked']) || isset($data['invalid'])) return $data;
            }
            $json = json_encode($data, JSON_UNESCAPED_UNICODE);
            $h = md5($json);
            return $h === $known ? ['same' => true, 'h' => $h] : ['h' => $h, 'data' => $data];
        }
    }
    fail('Richiesta sconosciuta.');
}
