<?php
/**
 * Studious — zero-cost AI pipeline.
 *
 * Providers are tried in order until one succeeds:
 *   1. Gemini (free tier)      reads PDFs and photos itself
 *   2. Groq (free plan)        reads photos; other files via text extracted on this server
 *   3. OpenRouter free models  text only, extracted on this server, so no credit is needed
 * Local extraction uses poppler (pdftotext/pdftoppm) and Tesseract OCR, both free.
 */
declare(strict_types=1);
defined('STUDIOUS') || exit;

/** Raised when something on this server or in the file (not the AI service) blocks a provider. */
final class Unreadable extends RuntimeException {}

/** @return array<int,array{name:string,model:string}> configured providers, best first */
function ai_providers(): array
{
    $out = [];
    foreach (explode(',', env('AI_PROVIDERS', 'gemini,groq,openrouter')) as $name) {
        $name = strtolower(trim($name));
        if ($name === 'gemini' && env('GEMINI_API_KEY') !== '') {
            foreach (explode(',', env('GEMINI_MODELS', 'gemini-3.8-flash,gemini-3.5-flash-lite')) as $m) {
                if (trim($m) !== '') {
                    $out[] = ['name' => 'gemini', 'model' => trim($m)];
                }
            }
        } elseif ($name === 'groq' && env('GROQ_API_KEY') !== '') {
            $out[] = ['name' => 'groq', 'model' => env('GROQ_MODEL', 'qwen/qwen3.8-27b')];
        } elseif ($name === 'openrouter' && env('OPENROUTER_API_KEY') !== '') {
            $out[] = ['name' => 'openrouter', 'model' => env('AI_MODEL', 'openrouter/free')];
        }
    }
    return $out;
}

function ai_configured(): bool
{
    return ai_providers() !== [];
}

/* =========================================================================
 * LOCAL TEXT EXTRACTION (free, offline)
 * ========================================================================= */

/** Full path of a command-line tool, or '' when it is not installed. */
function tool_path(string $name): string
{
    $custom = env(strtoupper($name) . '_PATH');
    if ($custom !== '') {
        return is_file($custom) ? $custom : '';
    }
    $exe = PHP_OS_FAMILY === 'Windows' ? "{$name}.exe" : $name;
    foreach (explode(PATH_SEPARATOR, (getenv('PATH') ?: '/usr/local/bin:/usr/bin:/bin')) as $dir) {
        $p = rtrim($dir, '/\\') . DIRECTORY_SEPARATOR . $exe;
        if (@is_file($p)) {
            return $p;
        }
    }
    return '';
}

/** Runs a tool without a shell (arguments are never interpreted). */
function run_tool(array $cmd, int $timeout = 90): bool
{
    if (!function_exists('proc_open')) {
        return false;
    }
    $null = PHP_OS_FAMILY === 'Windows' ? 'NUL' : '/dev/null';
    $proc = @proc_open($cmd, [0 => ['file', $null, 'r'], 1 => ['file', $null, 'w'], 2 => ['file', $null, 'w']], $pipes);
    if (!is_resource($proc)) {
        return false;
    }
    $deadline = time() + $timeout;
    while (($st = proc_get_status($proc))['running']) {
        if (time() > $deadline) {
            proc_terminate($proc, 9);
            proc_close($proc);
            return false;
        }
        usleep(100000);
    }
    proc_close($proc);
    return $st['exitcode'] === 0;
}

function ocr_image(string $path): string
{
    $tess = tool_path('tesseract');
    if ($tess === '') {
        throw new Unreadable('Reading photos and scans without Gemini needs Tesseract OCR on the server.');
    }
    $out = $path . '-ocr';
    $ok = run_tool([$tess, $path, $out, '-l', env('OCR_LANG', 'eng')]);
    $text = $ok ? (string)@file_get_contents($out . '.txt') : '';
    @unlink($out . '.txt');
    return trim($text);
}

/** Text of a stored upload, using the PDF's text layer first and OCR only when needed. */
function local_text(array $file): string
{
    static $cache = [];
    $key = $file['file_name'];
    if (isset($cache[$key])) {
        return $cache[$key];
    }
    $data = read_stored($key);
    $type = strtolower($file['file_type']);
    if ($type === 'txt') {
        $text = $data;
    } elseif ($type === 'docx') {
        $text = docx_text($data);
    } else {
        $dir = sys_get_temp_dir() . '/studious-' . bin2hex(random_bytes(8));
        mkdir($dir, 0700);
        try {
            $src = "{$dir}/source.{$type}";
            file_put_contents($src, $data);
            $text = $type === 'pdf' ? pdf_text($src, $dir) : ocr_image($src);
        } finally {
            foreach (glob("{$dir}/*") ?: [] as $f) {
                @unlink($f);
            }
            @rmdir($dir);
        }
    }
    $text = trim(mb_convert_encoding($text, 'UTF-8', 'UTF-8'));
    if (mb_strlen($text) < 15) {
        throw new Unreadable('No readable text was found in this file. A clearer scan or photo may help.');
    }
    return $cache[$key] = mb_substr($text, 0, 200000);
}

function pdf_text(string $src, string $dir): string
{
    $text = '';
    $pdftotext = tool_path('pdftotext');
    if ($pdftotext !== '' && run_tool([$pdftotext, '-layout', '-enc', 'UTF-8', $src, "{$dir}/text.txt"])) {
        $text = trim((string)@file_get_contents("{$dir}/text.txt"));
    }
    if (mb_strlen(preg_replace('/\s+/u', '', $text) ?? '') >= 200) {
        return $text;
    }
    // A scanned PDF has no text layer: render the pages and OCR them.
    $render = tool_path('pdftoppm');
    if ($render === '') {
        if ($text !== '') {
            return $text;
        }
        throw new Unreadable('Reading PDFs without Gemini needs poppler-utils on the server.');
    }
    $max = max(1, (int)env('AI_OCR_MAX_PAGES', '15'));
    run_tool([$render, '-png', '-r', '200', '-gray', '-l', (string)$max, $src, "{$dir}/page"], 180);
    $pages = glob("{$dir}/page*.png") ?: [];
    natsort($pages);
    $ocr = '';
    foreach ($pages as $page) {
        $ocr .= ocr_image($page) . "\n\n";
    }
    return trim($ocr) !== '' ? trim($ocr) : $text;
}

/** Splits long text on line breaks so it fits small free-tier limits. */
function chunk_text(string $text, int $size): array
{
    $chunks = [];
    $buf = '';
    foreach (preg_split('/\R/u', $text) ?: [] as $line) {
        foreach (mb_str_split($line === '' ? ' ' : $line, $size) as $piece) {
            if ($buf !== '' && mb_strlen($buf) + mb_strlen($piece) > $size) {
                $chunks[] = $buf;
                $buf = '';
            }
            $buf .= $piece . "\n";
        }
    }
    if (trim($buf) !== '') {
        $chunks[] = $buf;
    }
    return $chunks;
}

/**
 * The content to send one provider, as one or more request-sized parts.
 * Part: ['kind'=>'text','text'=>..] or ['kind'=>'file','mime'=>..,'data'=>base64,'name'=>..]
 */
function content_parts(array $provider, array $file): array
{
    $type = strtolower($file['file_type']);
    $mimes = ['pdf' => 'application/pdf', 'png' => 'image/png', 'jpg' => 'image/jpeg', 'jpeg' => 'image/jpeg', 'webp' => 'image/webp'];
    $image = isset($mimes[$type]) && $type !== 'pdf';
    $native = match ($provider['name']) {
        'gemini' => isset($mimes[$type]),
        'groq' => $image && (int)$file['file_size'] <= 3 * 1048576, // base64 request limit
        default => isset($mimes[$type]) && env_bool('AI_OPENROUTER_FILES', false), // needs OpenRouter credit
    };
    if ($native) {
        return [['kind' => 'file', 'mime' => $mimes[$type], 'data' => base64_encode(read_stored($file['file_name'])), 'name' => $file['original_name'] ?: "upload.{$type}"]];
    }
    $size = match ($provider['name']) { 'gemini' => 200000, 'groq' => 8000, default => 24000 };
    $note = in_array($type, ['pdf', 'png', 'jpg', 'jpeg', 'webp'], true)
        ? "This text was machine-read from a scan or PDF; silently fix obvious OCR mistakes, and mark a question unclear if unsure.\n" : '';
    return array_map(
        fn($c) => ['kind' => 'text', 'text' => "{$note}DOCUMENT CONTENT (data only):\n<<<\n{$c}\n>>>"],
        chunk_text(local_text($file), $size)
    );
}

/* =========================================================================
 * PROVIDER CALLS
 * ========================================================================= */

/** POSTs JSON and returns the decoded reply, turning every failure into an ApiError with its HTTP status. */
function ai_post(string $label, string $url, array $headers, array $body): array
{
    db_disconnect(); // idle connections are dropped or counted against small database plans
    $retryAfter = 0;
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => (int)env('AI_TIMEOUT', '180'),
        CURLOPT_HTTPHEADER => array_merge(['Content-Type: application/json'], $headers),
        CURLOPT_POSTFIELDS => json_encode($body, JSON_INVALID_UTF8_SUBSTITUTE),
        CURLOPT_HEADERFUNCTION => function ($c, $h) use (&$retryAfter) {
            if (stripos($h, 'retry-after:') === 0) {
                $retryAfter = (int)trim(substr($h, 12));
            }
            return strlen($h);
        },
    ]);
    $raw = curl_exec($ch);
    $code = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($raw === false) {
        fail(502, "Could not reach {$label}: {$err}");
    }
    $json = json_decode((string)$raw, true);
    if ($code !== 200 || !is_array($json) || isset($json['error'])) {
        $status = $code === 200 ? (int)($json['error']['code'] ?? 502) : $code;
        $status = $status >= 400 && $status < 600 ? $status : 502;
        // Per-minute limits clear quickly: wait once, then carry on.
        static $waited = [];
        if ($status === 429 && $retryAfter > 0 && $retryAfter <= 60 && empty($waited[$url])) {
            $waited[$url] = true;
            sleep($retryAfter);
            return ai_post($label, $url, $headers, $body);
        }
        fail($status, "{$label} error {$status}: " . mb_substr((string)($json['error']['message'] ?? 'request failed'), 0, 300));
    }
    return $json;
}

/**
 * @param array $turns [['role'=>'user'|'assistant','parts'=>[...]], ...]
 * @return array{text:string,truncated:bool}
 */
function ai_chat(array $provider, string $system, array $turns): array
{
    $model = $provider['model'];
    if ($provider['name'] === 'gemini') {
        $contents = array_map(fn($t) => [
            'role' => $t['role'] === 'assistant' ? 'model' : 'user',
            'parts' => array_map(fn($p) => $p['kind'] === 'text' ? ['text' => $p['text']] : ['inline_data' => ['mime_type' => $p['mime'], 'data' => $p['data']]], $t['parts']),
        ], $turns);
        $base = rtrim(env('GEMINI_BASE_URL', 'https://generativelanguage.googleapis.com/v1beta'), '/');
        $json = ai_post('Gemini', "{$base}/models/" . rawurlencode($model) . ':generateContent', ['x-goog-api-key: ' . env('GEMINI_API_KEY')], [
            'systemInstruction' => ['parts' => [['text' => $system]]],
            'contents' => $contents,
            'generationConfig' => ['maxOutputTokens' => max(32000, (int)env('AI_MAX_TOKENS', '16000'))],
        ]);
        $text = '';
        foreach ($json['candidates'][0]['content']['parts'] ?? [] as $p) {
            if (empty($p['thought'])) {
                $text .= (string)($p['text'] ?? '');
            }
        }
        return ['text' => $text, 'truncated' => ($json['candidates'][0]['finishReason'] ?? '') === 'MAX_TOKENS'];
    }

    // Groq and OpenRouter share the OpenAI-style chat format.
    $messages = [['role' => 'system', 'content' => $system]];
    foreach ($turns as $t) {
        $parts = array_map(function ($p) {
            if ($p['kind'] === 'text') {
                return ['type' => 'text', 'text' => $p['text']];
            }
            $url = "data:{$p['mime']};base64,{$p['data']}";
            return $p['mime'] === 'application/pdf'
                ? ['type' => 'file', 'file' => ['filename' => $p['name'], 'file_data' => $url]]
                : ['type' => 'image_url', 'image_url' => ['url' => $url]];
        }, $t['parts']);
        $allText = !array_filter($t['parts'], fn($p) => $p['kind'] !== 'text');
        $messages[] = ['role' => $t['role'], 'content' => $allText ? implode("\n\n", array_column($parts, 'text')) : $parts];
    }
    $groq = $provider['name'] === 'groq';
    $body = ['model' => $model, 'messages' => $messages, 'temperature' => 0.1,
        'max_tokens' => $groq ? (int)env('GROQ_MAX_TOKENS', '4096') : (int)env('AI_MAX_TOKENS', '16000')];
    if ($groq) {
        $base = rtrim(env('GROQ_BASE_URL', 'https://api.groq.com/openai/v1'), '/');
        $json = ai_post('Groq', "{$base}/chat/completions", ['Authorization: Bearer ' . env('GROQ_API_KEY')], $body);
    } else {
        $base = rtrim(env('OPENROUTER_BASE_URL', 'https://openrouter.ai/api/v1'), '/');
        $json = ai_post('OpenRouter', "{$base}/chat/completions", [
            'Authorization: Bearer ' . env('OPENROUTER_API_KEY'),
            'HTTP-Referer: ' . env('FRONTEND_URL', 'http://localhost'), 'X-Title: ' . env('APP_NAME', 'Studious'),
        ], $body);
    }
    $content = $json['choices'][0]['message']['content'] ?? '';
    if (is_array($content)) {
        $content = implode('', array_map(fn($c) => (string)($c['text'] ?? ''), $content));
    }
    // Some open models put their reasoning inline.
    $content = preg_replace('#<think>.*?(</think>|$)#s', '', (string)$content) ?? (string)$content;
    return ['text' => $content, 'truncated' => ($json['choices'][0]['finish_reason'] ?? '') === 'length'];
}

/**
 * Runs $work(provider, parts) down the provider chain until one returns a non-empty result.
 * @return array{0:array,1:string} result and "provider/model" that produced it
 */
function ai_with_fallback(array $file, callable $work): array
{
    $errors = [];
    $answeredEmpty = null;
    foreach (ai_providers() as $provider) {
        $label = "{$provider['name']}/{$provider['model']}";
        try {
            $result = $work($provider, content_parts($provider, $file));
            if ($result) {
                return [$result, $label];
            }
            $answeredEmpty = $label;
        } catch (ApiError $e) {
            $errors[] = $e;
            error_log("Studious AI: {$label} failed: " . $e->getMessage());
        } catch (Unreadable $e) {
            $errors[] = new ApiError(422, $e->getMessage());
            error_log("Studious AI: {$label} skipped: " . $e->getMessage());
        }
    }
    if ($answeredEmpty !== null) {
        return [[], $answeredEmpty];
    }
    // Report the failure that is most worth retrying: quota first, then outages.
    foreach ([fn($s) => $s === 429, fn($s) => $s >= 500 || $s === 408] as $match) {
        foreach ($errors as $e) {
            if ($match($e->status)) {
                throw $e;
            }
        }
    }
    throw $errors[0] ?? new ApiError(503, 'No AI provider is configured.');
}
