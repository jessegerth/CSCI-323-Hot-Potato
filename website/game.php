<?php
declare(strict_types=1);

const ROOM_TIMEOUT = 7200;
const PLAYER_LIMIT = 24;
const BRIDGE_LIMIT = 8;

final class GameError extends RuntimeException {}

function newRoom(float $now, string $host): array
{
    return [
        'updated' => $now, 'host' => $host, 'players' => [], 'bridges' => [],
        'sequence' => 0, 'question' => '', 'deck' => [], 'order' => [],
        'holder' => null, 'loser' => null, 'deadline' => 0,
        'turn' => random_int(1, 2147483647), 'round' => 0,
        'message' => 'Connect at least two players.',
    ];
}

function playerTimeout(array $player): int
{
    return $player['transport'] === 'Web' ? 30 : 6;
}

function connected(array $player, float $now): bool
{
    return $now - $player['seen'] <= playerTimeout($player);
}

function tick(array &$room, float $now): void
{
    // Rooms created before the host became a spectator can still have a host player.
    $host = $room['host'];
    if (isset($room['players'][$host])) {
        $hostWasHolder = $room['holder'] === $host;
        removePlayer($room, $host);
        $room['order'] = array_values(array_diff($room['order'], [$host]));
        if ($hostWasHolder || $room['loser'] === $host) {
            $room['loser'] = null;
            $room['message'] = 'Start a new round with the joined players.';
        }
    }
    $holder = $room['holder'];
    if ($holder !== null) {
        $player = $room['players'][$holder];
        $offlineAt = $player['seen'] + playerTimeout($player);
        if ($room['deadline'] <= $now && $room['deadline'] <= $offlineAt) {
            $room['loser'] = $holder;
            $room['holder'] = null;
            $room['message'] = $player['name'] . ' lost the round!';
        } elseif ($offlineAt < $now) {
            $room['holder'] = null;
            $room['message'] = 'The holder disconnected. Start a new round.';
        }
    }
    foreach ($room['players'] as $id => $player) {
        $retention = $player['transport'] === 'Web' ? 300 : 30;
        if ($now - $player['seen'] > $retention) {
            unset($room['players'][$id]);
        }
    }
    foreach ($room['bridges'] as $token => $seen) {
        if ($now - $seen > 300) {
            unset($room['bridges'][$token]);
        }
    }
}

function activePlayers(array $room, float $now): array
{
    return array_filter($room['players'], static fn(array $p): bool => connected($p, $now));
}

function joinPhone(array &$room, float $now, string $name): string
{
    if (count(activePlayers($room, $now)) >= PLAYER_LIMIT) {
        throw new GameError('This game is full.', 409);
    }
    $id = bin2hex(random_bytes(16));
    $room['sequence']++;
    $label = $name === '' ? 'Player ' . $room['sequence'] : $name;
    $used = array_column($room['players'], 'name');
    $displayName = $label;
    for ($suffix = 2; in_array($displayName, $used, true); $suffix++) {
        $displayName = "$label ($suffix)";
    }
    $room['players'][$id] = [
        'name' => $displayName,
        'transport' => 'Web', 'seen' => $now,
    ];
    return $id;
}

function addBridge(array &$room, float $now): string
{
    if (count($room['bridges']) >= BRIDGE_LIMIT) {
        throw new GameError('This game has reached its bridge limit.', 409);
    }
    $token = bin2hex(random_bytes(16));
    $room['bridges'][$token] = $now;
    return $token;
}

function removePlayer(array &$room, string $id): void
{
    if ($room['holder'] === $id) {
        $room['holder'] = null;
        $room['message'] = 'The holder disconnected. Start a new round.';
    }
    unset($room['players'][$id]);
}

function removeBridge(array &$room, string $token): void
{
    foreach ($room['players'] as $id => $player) {
        if (($player['bridge'] ?? null) === $token) {
            removePlayer($room, $id);
        }
    }
    unset($room['bridges'][$token]);
}

function advanceTurn(array &$room): void
{
    // Firmware stores turn numbers in a 32-bit unsigned long. Zero means no pass.
    $room['turn'] = $room['turn'] === 4294967295 ? 1 : $room['turn'] + 1;
}

function startRound(array &$room, float $now, bool $skip): void
{
    $players = activePlayers($room, $now);
    if (count($players) < 2 || ($room['holder'] !== null) !== $skip) {
        return;
    }

    if (!$room['deck']) {
        $room['deck'] = json_decode(file_get_contents(__DIR__ . '/questions.json'), true, 512, JSON_THROW_ON_ERROR);
        shuffle($room['deck']);
        $last = count($room['deck']) - 1;
        if ($last > 0 && $room['deck'][$last] === $room['question']) {
            [$room['deck'][0], $room['deck'][$last]] = [$room['deck'][$last], $room['deck'][0]];
        }
    }
    $room['question'] = array_pop($room['deck']);
    $room['order'] = array_keys($players);
    $room['holder'] = array_rand($players);
    $room['loser'] = null;
    $room['deadline'] = $now + random_int(20000, 45000) / 1000;
    $room['round']++;
    advanceTurn($room);
    $room['message'] = 'Say a correct answer aloud, then pass the potato.';
}

function passPotato(array &$room, string $id, int $turn, float $now): void
{
    if ($room['holder'] !== $id || $room['turn'] !== $turn) {
        return;
    }
    $index = array_search($id, $room['order'], true);
    $next = array_merge(array_slice($room['order'], $index + 1), array_slice($room['order'], 0, $index));
    foreach ($next as $peer) {
        if (isset($room['players'][$peer]) && connected($room['players'][$peer], $now)) {
            $room['holder'] = $peer;
            break;
        }
    }
    advanceTurn($room);
}

function playerStatus(array $room, string $id): array
{
    return match (true) {
        $room['holder'] === $id => ['H', $room['turn']],
        $room['loser'] === $id => ['L', 0],
        $room['holder'] !== null && in_array($id, $room['order'], true) => ['W', 0],
        default => ['R', 0],
    };
}

function phoneState(array $room, string $id): array
{
    [$state, $turn] = playerStatus($room, $id);
    return [
        'host' => false, 'name' => $room['players'][$id]['name'],
        'state' => $state, 'turn' => $turn, 'question' => $room['question'],
        'round_active' => $room['holder'] !== null,
    ];
}

function hostState(array $room, float $now): array
{
    $holder = $room['holder'];
    $players = [];
    foreach (activePlayers($room, $now) as $key => $player) {
        $players[] = [
            'name' => $player['name'], 'transport' => $player['transport'],
            'holder' => $key === $holder,
        ];
    }
    return [
        'host' => true, 'question' => $room['question'],
        'round' => $room['round'], 'round_active' => $holder !== null,
        'message' => $room['message'], 'holder' => $holder === null ? null : $room['players'][$holder]['name'],
        'players' => $players,
    ];
}

function bridgeState(array &$room, string $token, array $devices, float $now): array
{
    $room['bridges'][$token] = $now;
    $activeCount = count(activePlayers($room, $now));
    $accepted = [];
    foreach ($devices as $device) {
        $id = 'nesso:' . $device['id'];
        $existing = $room['players'][$id] ?? null;
        if ($existing !== null && connected($existing, $now)) {
            if ($existing['bridge'] !== $token) {
                continue;
            }
        } elseif ($activeCount >= PLAYER_LIMIT) {
            continue;
        } else {
            $activeCount++;
        }
        $room['players'][$id] = [
            'name' => 'Nesso ' . strtoupper($device['id']), 'transport' => $device['transport'],
            'seen' => $now, 'bridge' => $token,
        ];
        $accepted[$id] = $device['turn'];
    }

    // Refresh every accepted controller before resolving passes or returning statuses.
    foreach ($accepted as $id => $turn) {
        if ($turn > 0) {
            passPotato($room, $id, $turn, $now);
        }
    }
    $statuses = [];
    foreach ($accepted as $id => $turn) {
        [$state, $nextTurn] = playerStatus($room, $id);
        $statuses[substr($id, 6)] = "$state $nextTurn";
    }
    return ['devices' => (object) $statuses];
}
