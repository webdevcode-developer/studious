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

// Setup check: php worker.php --check
if (in_array('--check', $argv, true)) {
    echo 'AI providers : ' . (implode(', ', array_map(fn($p) => "{$p['name']}/{$p['model']}", ai_providers())) ?: 'NONE (add GEMINI_API_KEY)') . PHP_EOL;
    foreach (['pdftotext', 'pdftoppm', 'tesseract'] as $tool) {
        echo str_pad($tool, 13) . ': ' . (tool_path($tool) ?: 'not installed (only needed for the fallback providers)') . PHP_EOL;
    }
    if (!drive_configured()) {
        echo 'Google Drive : not configured, files are stored in ' . upload_dir() . PHP_EOL;
    } else {
        try {
            $key = null;
            $tmp = tempnam(sys_get_temp_dir(), 'chk');
            file_put_contents($tmp, 'Studious connection test. Safe to delete.');
            $key = drive_upload($tmp, 'studious-connection-test.txt', 'text/plain');
            unlink($tmp);
            drive_read(substr($key, 6));
            echo 'Google Drive : OK, a small test file was uploaded and read back' . PHP_EOL;
        } catch (Throwable $e) {
            echo 'Google Drive : FAILED - ' . $e->getMessage() . PHP_EOL;
        }
    }
    exit(0);
}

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
