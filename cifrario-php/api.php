<?php
// Punto di ingresso delle richieste del gioco (chiamato dalle pagine con fetch).
require __DIR__ . '/gioco.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

try {
    if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fail('Metodo non consentito.');
    if (!function_exists('mb_substr')) fail("Al server manca l'estensione PHP mbstring.");
    $raw = (string)file_get_contents('php://input');
    if (strlen($raw) > 200000) fail('Richiesta troppo grande.');
    $body = json_decode($raw !== '' ? $raw : '{}', true);
    if (!is_array($body)) fail('Richiesta non valida.');
    echo json_encode(handle_api((string)($_GET['r'] ?? ''), $body), JSON_UNESCAPED_UNICODE);
} catch (GameError $e) {
    http_response_code(400);
    echo json_encode(['error' => $e->getMessage()], JSON_UNESCAPED_UNICODE);
} catch (Throwable $e) {
    error_log('Cifrario: ' . $e);
    http_response_code(500);
    echo json_encode(['error' => 'Errore interno del server.'], JSON_UNESCAPED_UNICODE);
}
