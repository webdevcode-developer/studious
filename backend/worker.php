<?php
/**
 * Studious background worker: processes queued uploads with the AI agent.
 *   php worker.php          run forever (Docker starts this automatically)
 *   php worker.php --once   drain the queue and exit (suits cron / Windows Task Scheduler)
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit;
}
require __DIR__ . '/api.php';

$once = in_array('--once', $argv, true);
$started = time();
do {
    $busy = false;
    try {
        db()->prepare('REPLACE INTO app_meta(meta_key, meta_value) VALUES(?, ?)')->execute(['worker_heartbeat', (string)($once ? 0 : time())]);
        $busy = process_next_submission();
    } catch (Throwable $e) {
        error_log('Studious worker: ' . $e->getMessage());
    }
    if (!$busy) {
        if ($once) {
            break;
        }
        db_disconnect(); // small database plans allow very few connections
        sleep(max(2, (int)env('WORKER_POLL_SECONDS', '5')));
    }
    // Restart hourly (the supervisor loop brings it back) so memory never creeps.
} while ($once || time() - $started < 3600);
