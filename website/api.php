<?php
declare(strict_types=1);

require __DIR__ . '/game.php';
require __DIR__ . '/storage.php';

function matches(mixed $value, string $pattern): bool
{
    return is_string($value) && preg_match($pattern, $value) === 1;
}

function validTurn(mixed $value): bool
{
    return is_int($value) && $value >= 0 && $value <= 4294967295;
}

function playerName(mixed $value): string
{
    $name = is_string($value) ? preg_replace('/\A[\p{Z}\s]+|[\p{Z}\s]+\z/u', '', $value) : null;
    if (!matches($name, '/\A[^\p{Cc}]{0,30}\z/u')) {
        throw new GameError('Enter a name of up to 30 characters.', 400);
    }
    return $name;
}

function deviceBatch(mixed $devices): array
{
    if (!is_array($devices) || !array_is_list($devices) || count($devices) > PLAYER_LIMIT) {
        throw new GameError('Invalid controller list.', 400);
    }
    $ids = [];
    foreach ($devices as $device) {
        if (!is_array($device) || !matches($device['id'] ?? null, '/\A[0-9a-f]{12}\z/')
            || !in_array($device['transport'] ?? null, ['Wi-Fi', 'BLE'], true)
            || !validTurn($device['turn'] ?? null) || isset($ids[$device['id']])) {
            throw new GameError('Invalid controller.', 400);
        }
        $ids[$device['id']] = true;
    }
    return $devices;
}

function handleRequest(array $request): array
{
    $action = $request['action'] ?? null;
    if (!in_array($action, ['create', 'join', 'connect', 'poll', 'pass', 'start', 'skip', 'bridge', 'disconnect', 'leave'], true)) {
        throw new GameError('Unknown game action.', 400);
    }
    if (in_array($action, ['create', 'join', 'connect'], true)) {
        limitEntryRequests($action);
    }
    if ($action === 'create') {
        return createGame();
    }

    $code = $request['code'] ?? null;
    $token = $request['token'] ?? null;
    if (!matches($code, '/\A[0-9]{4}\z/')) {
        throw new GameError('Enter a four-digit game code.', 400);
    }
    if ($action !== 'join' && $action !== 'connect' && !matches($token, '/\A[0-9a-f]{32}\z/')) {
        throw new GameError('This connection has expired. Rejoin the game.', 403);
    }
    $turn = $request['turn'] ?? null;
    $round = $request['round'] ?? null;
    if (($action === 'pass' && !validTurn($turn))
        || (in_array($action, ['start', 'skip'], true) && (!is_int($round) || $round < 0))) {
        throw new GameError('Invalid round action.', 400);
    }
    $devices = $action === 'bridge' ? deviceBatch($request['devices'] ?? null) : [];
    $name = $action === 'join' ? playerName($request['name'] ?? '') : '';

    return updateRecord('room-' . $code, static function (&$room) use ($action, $code, $token, $turn, $round, $devices, $name): array {
        $now = microtime(true);
        if ($room === null || $now - $room['updated'] > ROOM_TIMEOUT) {
            throw new GameError('Game code not found or expired.', 404);
        }
        tick($room, $now);
        $room['updated'] = $now;
        if ($action === 'connect') {
            return ['token' => addBridge($room, $now)];
        }
        if ($action === 'bridge' || $action === 'disconnect') {
            if (!isset($room['bridges'][$token])) {
                throw new GameError('This bridge connection has expired. Reconnect with the game code.', 403);
            }
            if ($action === 'disconnect') {
                removeBridge($room, $token);
                return ['disconnected' => true];
            }
            return bridgeState($room, $token, $devices, $now);
        }

        if ($action === 'join') {
            $id = joinPhone($room, $now, $name);
            return ['code' => $code, 'token' => $id] + phoneState($room, $id);
        }
        if ($token === $room['host']) {
            if ($action === 'pass') {
                throw new GameError('Only joined players can pass the potato.', 403);
            }
            if ($action === 'leave') {
                $room['updated'] = 0;
                return ['left' => true];
            }
            if (($action === 'start' || $action === 'skip') && $round === $room['round']) {
                startRound($room, $now, $action === 'skip');
            }
            return ['code' => $code, 'token' => $token] + hostState($room, $now);
        }
        if (!isset($room['players'][$token]) || $room['players'][$token]['transport'] !== 'Web') {
            throw new GameError('This player connection has expired. Rejoin the game.', 403);
        }
        if (in_array($action, ['start', 'skip'], true)) {
            throw new GameError('Only the host can control the round.', 403);
        }
        if ($action === 'leave') {
            removePlayer($room, $token);
            return ['left' => true];
        }
        if (!connected($room['players'][$token], $now) && count(activePlayers($room, $now)) >= PLAYER_LIMIT) {
            throw new GameError('This game is full.', 409);
        }
        $room['players'][$token]['seen'] = $now;
        if ($action === 'pass') {
            passPotato($room, $token, $turn, $now);
        }
        return ['code' => $code, 'token' => $token] + phoneState($room, $token);
    });
}

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
try {
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        header('Allow: POST');
        throw new GameError('Use POST for game requests.', 405);
    }
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json') {
        throw new GameError('Expected application/json.', 415);
    }
    $body = file_get_contents('php://input', false, null, 0, 4097);
    if ($body === false || strlen($body) > 4096) {
        throw new GameError('Game request is too large.', 413);
    }
    $request = json_decode($body, true);
    if (!is_array($request)) {
        throw new GameError('Invalid game request.', 400);
    }
    echo json_encode(handleRequest($request), JSON_THROW_ON_ERROR);
} catch (GameError $error) {
    http_response_code($error->getCode());
    echo json_encode(['error' => $error->getMessage()]);
} catch (Throwable $error) {
    error_log((string) $error);
    http_response_code(500);
    echo '{"error":"The game server could not complete the request."}';
}
