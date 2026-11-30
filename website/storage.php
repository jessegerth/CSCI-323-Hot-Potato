<?php
declare(strict_types=1);

// The lock has a stable path while updates replace the JSON snapshot atomically.
function updateRecord(string $key, callable $update, bool $create = false): mixed
{
    $directory = getenv('HOT_POTATO_STATE_DIR') ?: dirname(__DIR__) . '/state';
    $path = $directory . '/' . $key;
    $lock = @fopen($path . '.lock', $create ? 'c' : 'r');
    if ($lock === false) {
        if (!$create && !file_exists($path . '.lock')) {
            throw new GameError('Game code not found or expired.', 404);
        }
        throw new RuntimeException('Cannot open game storage.');
    }
    try {
        if (!flock($lock, LOCK_EX)) {
            throw new RuntimeException('Cannot lock game storage.');
        }
        clearstatcache(true, $path . '.json');
        $record = is_file($path . '.json')
            ? json_decode(file_get_contents($path . '.json'), true, 512, JSON_THROW_ON_ERROR)
            : null;
        $result = $update($record);
        if ($record !== null) {
            $temporary = tempnam($directory, 'write-');
            if ($temporary === false) {
                throw new RuntimeException('Cannot prepare game storage.');
            }
            try {
                $json = json_encode($record, JSON_THROW_ON_ERROR);
                if (file_put_contents($temporary, $json) !== strlen($json) || !rename($temporary, $path . '.json')) {
                    throw new RuntimeException('Cannot save the game.');
                }
            } finally {
                if (is_file($temporary)) {
                    unlink($temporary);
                }
            }
        }
        return $result;
    } finally {
        fclose($lock);
    }
}

function limitEntryRequests(string $action): void
{
    $ip = hash('sha256', $_SERVER['REMOTE_ADDR'] ?? 'local');
    $type = $action === 'create' ? 'create' : 'join';
    $limit = $type === 'create' ? 8 : 40;
    $minute = intdiv(time(), 60);
    updateRecord('rate-' . substr($ip, 0, 2), static function (&$record) use ($ip, $type, $limit, $minute): void {
        if (($record['minute'] ?? null) !== $minute) {
            $record = ['minute' => $minute, 'ips' => []];
        }
        $count = ($record['ips'][$ip][$type] ?? 0) + 1;
        if ($count > $limit) {
            throw new GameError('Too many attempts. Try again in a minute.', 429);
        }
        $record['ips'][$ip][$type] = $count;
    }, true);
}

function createGame(): array
{
    for ($attempt = 0; $attempt < 100; $attempt++) {
        $code = sprintf('%04d', random_int(0, 9999));
        $state = updateRecord('room-' . $code, static function (&$room): ?array {
            $now = microtime(true);
            if ($room !== null && $now - $room['updated'] <= ROOM_TIMEOUT) {
                return null;
            }
            $token = bin2hex(random_bytes(16));
            $room = newRoom($now, $token);
            return ['token' => $token] + hostState($room, $now);
        }, true);
        if ($state !== null) {
            return ['code' => $code] + $state;
        }
    }
    throw new GameError('All game codes are busy. Try again later.', 503);
}
