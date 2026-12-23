<?php
/**
 * Studious — listing, pagination, study tools and administration features.
 * Included by api.php (which holds the router, auth, storage and payments).
 */
declare(strict_types=1);
defined('STUDIOUS') || exit;

/* =========================================================================
 * PAGINATION + FILTER HELPERS
 * ========================================================================= */

function gp(string $key): string
{
    $v = $_GET[$key] ?? '';
    return is_scalar($v) ? trim((string)$v) : '';
}

function like_term(string $term): string
{
    return '%' . addcslashes($term, '%_\\') . '%';
}

/** Adds "(a LIKE ? OR b LIKE ?)" for the ?q= search box. */
function add_search(array &$where, array &$args, array $cols): void
{
    $term = gp('q');
    if ($term === '') {
        return;
    }
    $where[] = '(' . implode(' OR ', array_map(fn($c) => "{$c} LIKE ?", $cols)) . ')';
    foreach ($cols as $unused) {
        $args[] = like_term($term);
    }
}

function add_eq(array &$where, array &$args, string $param, string $col): void
{
    if ((int)gp($param) > 0) {
        $where[] = "{$col}=?";
        $args[] = (int)gp($param);
    }
}

/**
 * Runs a counted, limited query. Page numbers past the end are clamped to the last page.
 * @return array{data:array,page:int,limit:int,total:int,pages:int}
 */
function paged(string $select, string $from, array $where, array $args, string $order, ?callable $map = null): array
{
    $pdo = db();
    $cond = $where ? ' WHERE ' . implode(' AND ', $where) : '';
    $c = $pdo->prepare("SELECT COUNT(*) FROM {$from}{$cond}");
    $c->execute($args);
    $total = (int)$c->fetchColumn();
    $limit = min(100, max(1, (int)(gp('limit') ?: 20)));
    $pages = max(1, (int)ceil($total / $limit));
    $page = min($pages, max(1, (int)(gp('page') ?: 1)));
    $offset = ($page - 1) * $limit;
    $q = $pdo->prepare("SELECT {$select} FROM {$from}{$cond} ORDER BY {$order} LIMIT {$limit} OFFSET {$offset}");
    $q->execute($args);
    $rows = $q->fetchAll();
    if ($map) {
        $rows = array_map($map, $rows);
    }
    return ['data' => $rows, 'page' => $page, 'limit' => $limit, 'total' => $total, 'pages' => $pages];
}

function audit(string $action, string $target = '', string $details = ''): void
{
    $u = auth_user();
    db()->prepare('INSERT INTO audit_log(user_id,action,target,details) VALUES(?,?,?,?)')
        ->execute([$u['id'] ?? null, $action, mb_substr($target, 0, 120), mb_substr($details, 0, 255)]);
}

function notify(int $userId, string $title, string $body, string $link = ''): void
{
    db()->prepare('INSERT INTO notifications(user_id,title,body,link) VALUES(?,?,?,?)')
        ->execute([$userId, mb_substr($title, 0, 160), mb_substr($body, 0, 500), $link]);
}

function require_premium(): array
{
    $u = auth_user();
    if (!user_has_access($u)) {
        fail(402, 'An active subscription is required for this feature.');
    }
    return $u;
}

/** Extracts the option letter from answers such as "B", "B. Paris" or "B — Paris". */
function answer_letter(?string $answer, array $options): ?string
{
    $answer = trim((string)$answer);
    if ($answer === '' || !$options) {
        return null;
    }
    $keys = array_map(fn($k) => strtoupper((string)$k), array_keys($options));
    if (preg_match('/^\(?([A-Za-z])(?:\s*$|[\).:\-]|\s+[—–\-])/u', $answer, $m) && in_array(strtoupper($m[1]), $keys, true)) {
        return strtoupper($m[1]);
    }
    foreach ($options as $k => $v) {
        if (is_scalar($v) && strcasecmp(trim((string)$v), $answer) === 0) {
            return strtoupper((string)$k);
        }
    }
    return null;
}

/* =========================================================================
 * PUBLIC LOOKUPS
 * ========================================================================= */

function h_schools(array $p = []): never
{
    ok(['data' => db()->query('SELECT id,name,short_name,is_verified FROM schools WHERE is_active=1 ORDER BY name')->fetchAll()]);
}

/** Departments are only ever returned for one institution at a time. */
function h_departments(array $p = []): never
{
    $q = db()->prepare('SELECT d.id,d.school_id,d.name,d.is_verified FROM departments d JOIN schools s ON s.id=d.school_id
                        WHERE d.is_active=1 AND s.is_active=1 AND d.school_id=? ORDER BY d.name');
    $q->execute([(int)gp('school_id')]);
    ok(['data' => $q->fetchAll()]);
}

function h_catalog(array $p = []): never
{
    $where = ['q.is_published=1'];
    $args = [];
    add_eq($where, $args, 'school_id', 'q.school_id');
    add_eq($where, $args, 'department_id', 'q.department_id');
    add_search($where, $args, ['q.title', 'q.course_code']);
    ok(paged(
        'q.id,q.title,q.course_code,q.exam_year,q.level,s.name AS school,d.name AS department',
        'questions q JOIN schools s ON s.id=q.school_id JOIN departments d ON d.id=q.department_id',
        $where, $args, 'q.created_at DESC, q.id DESC'
    ));
}

/* =========================================================================
 * INSTITUTIONS AND DEPARTMENTS ADDED BY USERS
 * ========================================================================= */

/** Comparison key so "Dept. of Computer Science" and "computer science" are the same entry. */
function name_key(string $name): string
{
    $n = mb_strtolower(str_replace('&', ' and ', $name));
    $n = preg_replace('/[^\p{L}\p{N}]+/u', ' ', $n) ?? $n;
    $n = preg_replace('/^\s*(the )?(department|dept|faculty|school) of /u', '', $n) ?? $n;
    $n = preg_replace('/\s+(department|dept)\s*$/u', '', $n) ?? $n;
    $n = preg_replace('/\b(the|of)\b/u', ' ', $n) ?? $n;
    return trim(preg_replace('/\s+/u', ' ', $n) ?? $n);
}

function clean_entry_name(string $name, string $what): string
{
    $name = trim(preg_replace('/\s+/u', ' ', $name) ?? '');
    if (mb_strlen($name) < 3 || mb_strlen($name) > 150 || !preg_match('/\p{L}{2}/u', $name)
        || preg_match('#[<>{}\[\]]|https?:|www\.|@#i', $name)) {
        fail(422, "Enter the full, official name of your {$what}.");
    }
    return $name;
}

function find_by_name(array $rows, string $name): ?array
{
    $key = name_key($name);
    foreach ($rows as $r) {
        if (name_key($r['name']) === $key || (($r['short_name'] ?? '') !== '' && mb_strtolower($r['short_name']) === mb_strtolower($name))) {
            return $r;
        }
    }
    return null;
}

/**
 * Reads school_id|new_school and department_id|new_department from the request.
 * Typed names that match an existing entry reuse it instead of creating a duplicate.
 * @return array{0:int,1:int,2:array<int,array{0:string,1:int,2:string}>} school, department, newly created entries
 */
function resolve_school_department(): array
{
    $pdo = db();
    $added = [];
    $school = (int)inp('school_id');
    if (!$school && inp('new_school') !== '') {
        $name = clean_entry_name(inp('new_school'), 'institution');
        $match = find_by_name($pdo->query('SELECT id,name,short_name,is_active FROM schools')->fetchAll(), $name);
        if ($match) {
            $school = (int)$match['id'];
        } else {
            suggestion_limit();
            $pdo->prepare('INSERT INTO schools(name,short_name,is_verified) VALUES(?,?,0)')->execute([$name, mb_substr(inp('new_school_short'), 0, 40)]);
            $school = (int)$pdo->lastInsertId();
            $added[] = ['schools', $school, $name];
        }
    }
    $q = $pdo->prepare('SELECT 1 FROM schools WHERE id=? AND is_active=1');
    $q->execute([$school]);
    if (!$q->fetchColumn()) {
        fail(422, 'Choose your institution, or type its full name to add it.');
    }

    $dept = (int)inp('department_id');
    if (!$dept && inp('new_department') !== '') {
        $name = clean_entry_name(inp('new_department'), 'department');
        $q = $pdo->prepare('SELECT id,name,is_active FROM departments WHERE school_id=?');
        $q->execute([$school]);
        $match = find_by_name($q->fetchAll(), $name);
        if ($match) {
            $dept = (int)$match['id'];
        } else {
            suggestion_limit();
            $pdo->prepare('INSERT INTO departments(school_id,name,is_verified) VALUES(?,?,0)')->execute([$school, $name]);
            $dept = (int)$pdo->lastInsertId();
            $added[] = ['departments', $dept, $name];
        }
    }
    $q = $pdo->prepare('SELECT 1 FROM departments WHERE id=? AND school_id=? AND is_active=1');
    $q->execute([$dept, $school]);
    if (!$q->fetchColumn()) {
        fail(422, 'Choose your department, or type its name to add it.');
    }
    return [$school, $dept, $added];
}

/** Stops one connection from flooding the lists with made-up entries. */
function suggestion_limit(): void
{
    $q = db()->prepare("SELECT COUNT(*) FROM audit_log WHERE action='taxonomy.suggest' AND details=? AND created_at > (NOW() - INTERVAL 1 DAY)");
    $q->execute([client_ip()]);
    if ((int)$q->fetchColumn() >= max(1, (int)env('SUGGESTIONS_PER_DAY', '6'))) {
        fail(429, 'Too many new institutions or departments were added from your network today. Choose an existing one or try tomorrow.');
    }
    $all = (int)db()->query("SELECT COUNT(*) FROM audit_log WHERE action='taxonomy.suggest' AND created_at > (NOW() - INTERVAL 1 DAY)")->fetchColumn();
    if ($all >= max(1, (int)env('SUGGESTIONS_PER_DAY_TOTAL', '150'))) {
        fail(429, 'New entries are paused for today. Choose an existing one or try tomorrow.');
    }
}

function record_suggestions(array $added, int $userId): void
{
    foreach ($added as [$table, $id]) {
        db()->prepare("UPDATE {$table} SET created_by=? WHERE id=?")->execute([$userId, $id]);
        db()->prepare("INSERT INTO audit_log(user_id,action,target,details) VALUES(?,'taxonomy.suggest',?,?)")
            ->execute([$userId, "{$table}:{$id}", client_ip()]);
    }
}

function h_admin_school_verify(array $p): never
{
    db()->prepare('UPDATE schools SET is_verified=1 WHERE id=?')->execute([(int)$p['id']]);
    audit('school.verify', 'school:' . (int)$p['id']);
    ok(['message' => 'Institution verified.']);
}

function h_admin_department_verify(array $p): never
{
    db()->prepare('UPDATE departments SET is_verified=1 WHERE id=?')->execute([(int)$p['id']]);
    audit('department.verify', 'department:' . (int)$p['id']);
    ok(['message' => 'Department verified.']);
}

/** Moves everything from one department into another, then removes the duplicate. */
function move_department(int $from, int $to, int $toSchool): void
{
    foreach (['users', 'questions', 'materials', 'submissions'] as $table) {
        db()->prepare("UPDATE {$table} SET department_id=?, school_id=? WHERE department_id=?")->execute([$to, $toSchool, $from]);
    }
    db()->prepare('DELETE FROM departments WHERE id=?')->execute([$from]);
}

function h_admin_department_merge(array $p): never
{
    $from = (int)$p['id'];
    $to = (int)inp('into');
    $pdo = db();
    $q = $pdo->prepare('SELECT a.school_id FROM departments a JOIN departments b ON b.school_id=a.school_id WHERE a.id=? AND b.id=?');
    $q->execute([$from, $to]);
    $school = (int)$q->fetchColumn();
    if ($from === $to || !$school) {
        fail(422, 'Choose a different department of the same institution to merge into.');
    }
    $pdo->beginTransaction();
    move_department($from, $to, $school);
    audit('department.merge', "department:{$from}", "into department:{$to}");
    $pdo->commit();
    ok(['message' => 'Departments merged.']);
}

function h_admin_school_merge(array $p): never
{
    $from = (int)$p['id'];
    $to = (int)inp('into');
    $pdo = db();
    $q = $pdo->prepare('SELECT COUNT(*) FROM schools WHERE id IN (?,?)');
    $q->execute([$from, $to]);
    if ($from === $to || (int)$q->fetchColumn() !== 2) {
        fail(422, 'Choose a different institution to merge into.');
    }
    $pdo->beginTransaction();
    $list = $pdo->prepare('SELECT id,name FROM departments WHERE school_id=?');
    $list->execute([$to]);
    $targets = $list->fetchAll();
    $list->execute([$from]);
    foreach ($list->fetchAll() as $d) {
        if ($match = find_by_name($targets, $d['name'])) {
            move_department((int)$d['id'], (int)$match['id'], $to);
        } else {
            $pdo->prepare('UPDATE departments SET school_id=? WHERE id=?')->execute([$to, $d['id']]);
            foreach (['users', 'questions', 'materials', 'submissions'] as $table) {
                $pdo->prepare("UPDATE {$table} SET school_id=? WHERE department_id=?")->execute([$to, $d['id']]);
            }
        }
    }
    foreach (['users', 'questions', 'materials', 'submissions'] as $table) {
        $pdo->prepare("UPDATE {$table} SET school_id=?, department_id=NULL WHERE school_id=? AND department_id IS NULL")->execute([$to, $from]);
    }
    $pdo->prepare('DELETE FROM schools WHERE id=?')->execute([$from]);
    audit('school.merge', "school:{$from}", "into school:{$to}");
    $pdo->commit();
    ok(['message' => 'Institutions merged.']);
}

/* =========================================================================
 * STUDENT: DASHBOARD, LIBRARY, PROFILE
 * ========================================================================= */

/** WHERE clause limiting a table alias to what this user may browse. */
function scope_for(array $u, string $a): array
{
    $where = ["{$a}.is_published=1"];
    $args = [];
    if ($u['role'] === 'admin') {
        add_eq($where, $args, 'school_id', "{$a}.school_id");
        add_eq($where, $args, 'department_id', "{$a}.department_id");
    } else {
        // Students only see their own institution and department.
        $where[] = "{$a}.school_id=?";
        $args[] = (int)$u['school_id'];
        $where[] = "{$a}.department_id=?";
        $args[] = (int)$u['department_id'];
    }
    return [$where, $args];
}

function h_dashboard(array $p = []): never
{
    $u = auth_user();
    $pdo = db();
    $count = function (string $sql, array $args) use ($pdo): int {
        $q = $pdo->prepare($sql);
        $q->execute($args);
        return (int)$q->fetchColumn();
    };
    [$w, $a] = scope_for($u, 'q');
    $questions = $count('SELECT COUNT(*) FROM questions q WHERE ' . implode(' AND ', $w), $a);
    [$w, $a] = scope_for($u, 'm');
    $materials = $count('SELECT COUNT(*) FROM materials m WHERE ' . implode(' AND ', $w), $a);
    $st = $pdo->prepare('SELECT COUNT(*) AS n, ROUND(AVG(score/total*100)) AS avg FROM attempts WHERE user_id=? AND submitted_at IS NOT NULL AND total>0');
    $st->execute([$u['id']]);
    $practice = $st->fetch();
    $sub = active_subscription((int)$u['id']);
    $names = ['school' => '', 'department' => ''];
    if ($u['school_id']) {
        $q = $pdo->prepare('SELECT s.name AS school, d.name AS department FROM schools s LEFT JOIN departments d ON d.id=? AND d.school_id=s.id WHERE s.id=?');
        $q->execute([$u['department_id'], $u['school_id']]);
        $names = $q->fetch() ?: $names;
    }
    ok([
        'user' => $u,
        'school' => $names['school'],
        'department' => $names['department'],
        'counts' => [
            'questions' => $questions,
            'materials' => $materials,
            'bookmarks' => $count('SELECT COUNT(*) FROM bookmarks WHERE user_id=?', [$u['id']]),
            'contributions' => $count("SELECT COUNT(*) FROM submissions WHERE user_id=? AND status='approved'", [$u['id']]),
            'attempts' => (int)$practice['n'],
            'average' => $practice['avg'] !== null ? (int)$practice['avg'] : null,
        ],
        'premium' => user_has_access($u),
        'subscription' => $sub ? ['plan' => $sub['name'], 'starts_at' => $sub['starts_at'], 'ends_at' => $sub['access_until'] ?: $sub['ends_at']] : null,
    ]);
}

function question_view(array $r, array $u, bool $premium): array
{
    return [
        'id' => (int)$r['id'], 'course_code' => $r['course_code'], 'title' => $r['title'],
        'exam_year' => (int)$r['exam_year'], 'level' => $r['level'], 'curriculum_version' => $r['curriculum_version'],
        'school' => $r['school'], 'department' => $r['department'], 'question_text' => $r['question_text'],
        'options' => $r['options_json'] ? json_decode($r['options_json'], true) : null,
        'image_url' => $r['image_file'] ? sign_file_url($r['image_file'], 'q', (int)$u['id']) : null,
        'bookmarked' => !empty($r['bookmarked']),
        'ai_answer' => (bool)$r['ai_answer'],
        // Answers and notes are never sent to non-subscribers.
        'correct_answer' => $premium ? $r['correct_answer'] : null,
        'explanation' => $premium ? $r['explanation'] : null,
    ];
}

function h_questions(array $p = []): never
{
    $u = auth_user();
    $premium = user_has_access($u);
    [$where, $args] = scope_for($u, 'q');
    $level = array_key_exists('level', $_GET) ? gp('level') : ($u['role'] === 'admin' ? '' : $u['level']);
    if ($level !== '') { $where[] = 'q.level=?'; $args[] = $level; }
    if (gp('course') !== '') { $where[] = 'q.course_code LIKE ?'; $args[] = like_term(gp('course')); }
    add_eq($where, $args, 'year', 'q.exam_year');
    add_eq($where, $args, 'id', 'q.id');
    add_search($where, $args, ['q.title', 'q.question_text', 'q.course_code']);
    if (gp('saved') === '1') {
        $where[] = 'EXISTS(SELECT 1 FROM bookmarks b WHERE b.question_id=q.id AND b.user_id=?)';
        $args[] = $u['id'];
    }
    $uid = (int)$u['id'];
    $res = paged(
        "q.*, s.name AS school, d.name AS department, EXISTS(SELECT 1 FROM bookmarks b WHERE b.question_id=q.id AND b.user_id={$uid}) AS bookmarked",
        'questions q JOIN schools s ON s.id=q.school_id JOIN departments d ON d.id=q.department_id',
        $where, $args, 'q.course_code, q.exam_year DESC, q.id',
        fn($r) => question_view($r, $u, $premium)
    );
    ok(['premium' => $premium] + $res);
}

/** Course codes available to this user, for the course browser and practice setup. */
function h_courses(array $p = []): never
{
    [$where, $args] = scope_for(auth_user(), 'q');
    $q = db()->prepare(
        'SELECT q.course_code, COUNT(*) AS questions, SUM(q.options_json IS NOT NULL) AS objective
         FROM questions q WHERE ' . implode(' AND ', $where) . ' GROUP BY q.course_code ORDER BY q.course_code LIMIT 200'
    );
    $q->execute($args);
    ok(['data' => array_map(fn($r) => ['course_code' => $r['course_code'], 'questions' => (int)$r['questions'], 'objective' => (int)$r['objective']], $q->fetchAll())]);
}

function h_materials(array $p = []): never
{
    $u = auth_user();
    $premium = user_has_access($u);
    [$where, $args] = scope_for($u, 'm');
    if (gp('course') !== '') { $where[] = 'm.course_code LIKE ?'; $args[] = like_term(gp('course')); }
    if (gp('level') !== '') { $where[] = "m.level IN (?, 'All levels')"; $args[] = gp('level'); }
    add_search($where, $args, ['m.title', 'm.description', 'm.course_code']);
    $res = paged(
        'm.id,m.level,m.curriculum_version,m.course_code,m.title,m.description,m.file_name,m.file_type,m.file_size,d.name AS department',
        'materials m JOIN departments d ON d.id=m.department_id',
        $where, $args, 'm.created_at DESC, m.id DESC',
        fn($r) => [
            'id' => (int)$r['id'], 'level' => $r['level'], 'curriculum_version' => $r['curriculum_version'],
            'course_code' => $r['course_code'], 'title' => $r['title'], 'description' => $r['description'],
            'file_type' => $r['file_type'], 'file_size' => (int)$r['file_size'], 'department' => $r['department'],
            'download_url' => $premium ? sign_file_url($r['file_name'], 'm', (int)$u['id']) : null,
        ]
    );
    ok(['premium' => $premium] + $res);
}

function h_payments_mine(array $p = []): never
{
    ok(paged('r.*, p.name AS plan_name', 'payment_requests r JOIN plans p ON p.id=r.plan_id',
        ['r.user_id=?'], [auth_user()['id']], 'r.created_at DESC, r.id DESC', 'payment_view'));
}

function h_bookmark_toggle(array $p): never
{
    $u = auth_user();
    $pdo = db();
    $id = (int)$p['id'];
    $del = $pdo->prepare('DELETE FROM bookmarks WHERE user_id=? AND question_id=?');
    $del->execute([$u['id'], $id]);
    if ($del->rowCount()) {
        ok(['bookmarked' => false, 'message' => 'Removed from saved.']);
    }
    [$where, $args] = scope_for($u, 'q');
    $where[] = 'q.id=?';
    $args[] = $id;
    $q = $pdo->prepare('SELECT 1 FROM questions q WHERE ' . implode(' AND ', $where));
    $q->execute($args);
    if (!$q->fetchColumn()) {
        fail(404, 'Question not found.');
    }
    $pdo->prepare('INSERT IGNORE INTO bookmarks(user_id,question_id) VALUES(?,?)')->execute([$u['id'], $id]);
    ok(['bookmarked' => true, 'message' => 'Saved for later.']);
}

function h_report_create(array $p): never
{
    $reasons = ['wrong_answer', 'typo', 'unreadable', 'wrong_course', 'copyright', 'other'];
    $reason = inp('reason');
    if (!in_array($reason, $reasons, true)) {
        fail(422, 'Choose what is wrong with this question.');
    }
    $u = auth_user();
    $pdo = db();
    [$where, $args] = scope_for($u, 'q');
    $where[] = 'q.id=?';
    $args[] = (int)$p['id'];
    $q = $pdo->prepare('SELECT 1 FROM questions q WHERE ' . implode(' AND ', $where));
    $q->execute($args);
    if (!$q->fetchColumn()) {
        fail(404, 'Question not found.');
    }
    $q = $pdo->prepare("SELECT COUNT(*) FROM reports WHERE user_id=? AND status='open'");
    $q->execute([$u['id']]);
    if ((int)$q->fetchColumn() >= 20) {
        fail(429, 'You have many open reports already. Please wait for them to be reviewed.');
    }
    $pdo->prepare('INSERT INTO reports(user_id,question_id,reason,details) VALUES(?,?,?,?)')
        ->execute([$u['id'], (int)$p['id'], $reason, mb_substr(inp('details'), 0, 1000)]);
    ok(['message' => 'Thank you. An administrator will check it.'], 201);
}

function h_notifications(array $p = []): never
{
    $u = auth_user();
    $q = db()->prepare('SELECT id,title,body,link,read_at,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 30');
    $q->execute([$u['id']]);
    $c = db()->prepare('SELECT COUNT(*) FROM notifications WHERE user_id=? AND read_at IS NULL');
    $c->execute([$u['id']]);
    ok(['data' => $q->fetchAll(), 'unread' => (int)$c->fetchColumn()]);
}

function h_notifications_read(array $p = []): never
{
    db()->prepare('UPDATE notifications SET read_at=NOW() WHERE user_id=? AND read_at IS NULL')->execute([auth_user()['id']]);
    ok();
}

function h_profile_update(array $p = []): never
{
    $u = auth_user();
    $name = inp('name');
    $level = inp('level');
    if ($name === '') {
        fail(422, 'Your name is required.');
    }
    if ($u['role'] === 'admin') {
        db()->prepare('UPDATE users SET name=? WHERE id=?')->execute([mb_substr($name, 0, 160), $u['id']]);
    } else {
        if ($level === '') {
            fail(422, 'Choose your level.');
        }
        $pdo = db();
        $pdo->beginTransaction();
        [$school, $dept, $added] = resolve_school_department();
        $pdo->prepare('UPDATE users SET name=?, school_id=?, department_id=?, level=? WHERE id=?')
            ->execute([mb_substr($name, 0, 160), $school, $dept, mb_substr($level, 0, 30), $u['id']]);
        record_suggestions($added, $u['id']);
        $pdo->commit();
    }
    $q = db()->prepare('SELECT id,name,email,role,school_id,department_id,level FROM users WHERE id=?');
    $q->execute([$u['id']]);
    ok(['message' => 'Profile updated.', 'user' => public_user($q->fetch())]);
}

function set_password(int $userId, string $password): void
{
    db()->prepare('UPDATE users SET password_hash=? WHERE id=?')->execute([password_hash($password, PASSWORD_DEFAULT), $userId]);
    db()->prepare('DELETE FROM auth_tokens WHERE user_id=?')->execute([$userId]); // sign out everywhere
}

function h_password_change(array $p = []): never
{
    $u = auth_user();
    $new = (string)(input()['new_password'] ?? '');
    if (strlen($new) < 8) {
        fail(422, 'The new password must be at least 8 characters.');
    }
    throttle_check($u['email']);
    $q = db()->prepare('SELECT password_hash FROM users WHERE id=?');
    $q->execute([$u['id']]);
    if (!password_verify((string)(input()['current_password'] ?? ''), (string)$q->fetchColumn())) {
        db()->prepare('INSERT INTO login_attempts(email,ip) VALUES(?,?)')->execute([$u['email'], client_ip()]);
        fail(422, 'Your current password is incorrect.');
    }
    set_password($u['id'], $new);
    ok(['message' => 'Password changed.', 'token' => issue_token($u['id'])]);
}

/** Completes a reset using the one-time code an administrator issued. */
function h_password_reset(array $p = []): never
{
    $email = strtolower(inp('email'));
    $code = strtoupper(preg_replace('/[^A-Za-z0-9]/', '', inp('code')));
    $new = (string)(input()['new_password'] ?? '');
    if (strlen($new) < 8) {
        fail(422, 'The new password must be at least 8 characters.');
    }
    throttle_check($email);
    $q = db()->prepare('SELECT u.id, r.code_hash FROM users u JOIN password_resets r ON r.user_id=u.id WHERE u.email=? AND u.is_active=1 AND r.expires_at>NOW()');
    $q->execute([$email]);
    $row = $q->fetch();
    if (!$row || !hash_equals($row['code_hash'], hash('sha256', $code))) {
        db()->prepare('INSERT INTO login_attempts(email,ip) VALUES(?,?)')->execute([$email, client_ip()]);
        fail(422, 'That email and reset code do not match, or the code has expired.');
    }
    db()->prepare('DELETE FROM password_resets WHERE user_id=?')->execute([$row['id']]);
    set_password((int)$row['id'], $new);
    ok(['message' => 'Password reset. You can now sign in.']);
}

/* =========================================================================
 * PRACTICE (timed, server-marked objective tests)
 * ========================================================================= */

function h_practice_start(array $p = []): never
{
    $u = require_premium();
    $course = inp('course');
    $count = min(60, max(1, (int)inp('count', '10')));
    $minutes = min(180, max(1, (int)inp('minutes', '10')));
    [$where, $args] = scope_for($u, 'q');
    $where[] = 'q.options_json IS NOT NULL';
    if ($course !== '') { $where[] = 'q.course_code=?'; $args[] = $course; }
    $q = db()->prepare('SELECT q.id,q.course_code,q.question_text,q.options_json,q.correct_answer,q.image_file FROM questions q WHERE ' . implode(' AND ', $where) . ' ORDER BY RAND() LIMIT 200');
    $q->execute($args);
    $picked = [];
    foreach ($q->fetchAll() as $r) {
        $opts = json_decode((string)$r['options_json'], true);
        if (!is_array($opts) || answer_letter($r['correct_answer'], $opts) === null) {
            continue; // cannot be marked automatically
        }
        $picked[] = [
            'id' => (int)$r['id'], 'course_code' => $r['course_code'], 'question_text' => $r['question_text'], 'options' => $opts,
            'image_url' => $r['image_file'] ? sign_file_url($r['image_file'], 'q', (int)$u['id'], 14400) : null,
        ];
        if (count($picked) >= $count) {
            break;
        }
    }
    if (!$picked) {
        fail(404, 'There are no auto-markable objective questions for this choice yet.');
    }
    db()->prepare('INSERT INTO attempts(user_id,course_code,total,duration_seconds,question_ids) VALUES(?,?,?,?,?)')
        ->execute([$u['id'], $course, count($picked), $minutes * 60, json_encode(array_column($picked, 'id'))]);
    ok(['attempt_id' => (int)db()->lastInsertId(), 'seconds' => $minutes * 60, 'questions' => $picked], 201);
}

function attempt_review(array $attempt): array
{
    $ids = array_map('intval', json_decode((string)$attempt['question_ids'], true) ?: []);
    $answers = json_decode((string)($attempt['answers'] ?? ''), true) ?: [];
    if (!$ids) {
        return [];
    }
    $q = db()->query('SELECT id,question_text,options_json,correct_answer,explanation,ai_answer FROM questions WHERE id IN (' . implode(',', $ids) . ')');
    $byId = [];
    foreach ($q->fetchAll() as $r) {
        $byId[(int)$r['id']] = $r;
    }
    $out = [];
    foreach ($ids as $id) {
        if (!isset($byId[$id])) {
            continue;
        }
        $r = $byId[$id];
        $opts = json_decode((string)$r['options_json'], true) ?: [];
        $correct = answer_letter($r['correct_answer'], $opts);
        $given = $answers[$id] ?? null;
        $out[] = [
            'id' => $id, 'question_text' => $r['question_text'], 'options' => $opts, 'given' => $given, 'correct' => $correct,
            'is_correct' => $given !== null && $given === $correct, 'explanation' => $r['explanation'], 'ai_answer' => (bool)$r['ai_answer'],
        ];
    }
    return $out;
}

function h_practice_submit(array $p): never
{
    $u = require_premium();
    $pdo = db();
    $q = $pdo->prepare('SELECT *, TIMESTAMPDIFF(SECOND, created_at, NOW()) AS elapsed FROM attempts WHERE id=? AND user_id=?');
    $q->execute([(int)$p['id'], $u['id']]);
    $a = $q->fetch();
    if (!$a) {
        fail(404, 'Practice session not found.');
    }
    if ($a['submitted_at'] !== null) {
        fail(409, 'This practice session has already been submitted.');
    }
    if ((int)$a['elapsed'] > (int)$a['duration_seconds'] + 120) {
        fail(410, 'Time ran out for this session. Start a new one.');
    }
    $given = input()['answers'] ?? [];
    $clean = [];
    foreach (json_decode((string)$a['question_ids'], true) ?: [] as $id) {
        if (isset($given[$id]) && is_scalar($given[$id])) {
            $clean[$id] = strtoupper(substr((string)$given[$id], 0, 1));
        }
    }
    $a['answers'] = json_encode($clean);
    $review = attempt_review($a);
    $score = count(array_filter($review, fn($r) => $r['is_correct']));
    $pdo->prepare('UPDATE attempts SET answers=?, score=?, total=?, submitted_at=NOW() WHERE id=? AND submitted_at IS NULL')
        ->execute([$a['answers'], $score, count($review), $a['id']]);
    ok(['score' => $score, 'total' => count($review), 'review' => $review]);
}

function h_practice_history(array $p = []): never
{
    ok(paged('id,course_code,score,total,submitted_at', 'attempts', ['user_id=?', 'submitted_at IS NOT NULL'], [auth_user()['id']], 'id DESC',
        fn($r) => ['id' => (int)$r['id'], 'course_code' => $r['course_code'], 'score' => (int)$r['score'], 'total' => (int)$r['total'], 'submitted_at' => $r['submitted_at']]));
}

/* =========================================================================
 * ADMIN
 * ========================================================================= */

function h_admin_overview(array $p = []): never
{
    $pdo = db();
    $count = fn(string $sql): int => (int)$pdo->query($sql)->fetchColumn();
    ok([
        'students'  => $count("SELECT COUNT(*) FROM users WHERE role='student'"),
        'questions' => $count('SELECT COUNT(*) FROM questions'),
        'materials' => $count('SELECT COUNT(*) FROM materials'),
        'schools'   => $count('SELECT COUNT(*) FROM schools'),
        'payments'  => $count('SELECT COUNT(*) FROM payment_requests'),
        'pending'   => $count("SELECT COUNT(*) FROM payment_requests WHERE status='pending'"),
        'active_subscriptions' => $count("SELECT COUNT(*) FROM subscriptions WHERE status='active' AND starts_at<=NOW() AND ends_at>NOW()"),
        'revenue'   => (float)$pdo->query("SELECT COALESCE(SUM(amount),0) FROM payment_requests WHERE status='success'")->fetchColumn(),
        'to_review' => $count("SELECT COUNT(*) FROM submissions WHERE status='review'"),
        'processing' => $count("SELECT COUNT(*) FROM submissions WHERE status IN ('queued','processing')"),
        'failed'    => $count("SELECT COUNT(*) FROM submissions WHERE status='failed'"),
        'reports'   => $count("SELECT COUNT(*) FROM reports WHERE status='open'"),
        'unverified' => $count('SELECT (SELECT COUNT(*) FROM schools WHERE is_verified=0) + (SELECT COUNT(*) FROM departments WHERE is_verified=0)'),
        'ai_configured' => ai_configured(),
    ]);
}

function content_filters(string $a, array $search): array
{
    $where = [];
    $args = [];
    add_eq($where, $args, 'school_id', "{$a}.school_id");
    add_eq($where, $args, 'department_id', "{$a}.department_id");
    if (in_array(gp('status'), ['published', 'draft'], true)) {
        $where[] = "{$a}.is_published=" . (gp('status') === 'published' ? 1 : 0);
    }
    add_search($where, $args, $search);
    return [$where, $args];
}

function h_admin_questions_list(array $p = []): never
{
    [$where, $args] = content_filters('q', ['q.title', 'q.course_code', 'q.question_text']);
    ok(paged(
        'q.id,q.course_code,q.title,q.level,q.curriculum_version,q.exam_year,q.is_published,s.name AS school,d.name AS department',
        'questions q JOIN schools s ON s.id=q.school_id JOIN departments d ON d.id=q.department_id',
        $where, $args, 'q.created_at DESC, q.id DESC',
        fn($r) => ['is_published' => (bool)$r['is_published']] + $r
    ));
}

function h_admin_question_get(array $p): never
{
    $q = db()->prepare('SELECT * FROM questions WHERE id=?');
    $q->execute([(int)$p['id']]);
    $r = $q->fetch();
    if (!$r) {
        fail(404, 'Question not found.');
    }
    $r['image_url'] = $r['image_file'] ? sign_file_url($r['image_file'], 'q', auth_user()['id']) : null;
    unset($r['image_file']);
    ok(['question' => $r]);
}

function h_admin_question_update(array $p): never
{
    $id = (int)$p['id'];
    foreach (['level', 'curriculum_version', 'course_code', 'title', 'question_text'] as $f) {
        if (inp($f) === '') {
            fail(422, 'Missing required field: ' . $f . '.');
        }
    }
    $year = (int)inp('exam_year');
    if ($year < 1950 || $year > 2100) {
        fail(422, 'Enter a valid exam year.');
    }
    $opts = inp('options_json');
    if ($opts !== '' && !is_array(json_decode($opts, true))) {
        fail(422, 'Options must be valid JSON.');
    }
    $q = db()->prepare('SELECT 1 FROM questions WHERE id=?');
    $q->execute([$id]);
    if (!$q->fetchColumn()) {
        fail(404, 'Question not found.');
    }
    $img = store_upload($_FILES['image'] ?? [], ['png', 'jpg', 'jpeg', 'webp', 'gif']);
    db()->prepare(
        'UPDATE questions SET level=?,curriculum_version=?,course_code=?,title=?,exam_year=?,question_text=?,options_json=?,correct_answer=?,explanation=?,ai_answer=0,image_file=COALESCE(?,image_file) WHERE id=?'
    )->execute([inp('level'), inp('curriculum_version'), inp('course_code'), inp('title'), $year, inp('question_text'),
        $opts !== '' ? $opts : null, inp('correct_answer'), inp('explanation'), $img['key'] ?? null, $id]);
    audit('question.update', "question:{$id}");
    ok(['message' => 'Question updated.']);
}

function h_admin_question_delete(array $p): never
{
    $id = (int)$p['id'];
    $pdo = db();
    $st = $pdo->prepare('DELETE FROM questions WHERE id=?');
    $st->execute([$id]);
    if (!$st->rowCount()) {
        fail(404, 'Question not found.');
    }
    audit('question.delete', "question:{$id}");
    ok(['message' => 'Question deleted.']);
}

function h_admin_material_delete(array $p): never
{
    $id = (int)$p['id'];
    $st = db()->prepare('DELETE FROM materials WHERE id=?');
    $st->execute([$id]);
    if (!$st->rowCount()) {
        fail(404, 'Material not found.');
    }
    audit('material.delete', "material:{$id}");
    ok(['message' => 'Material removed from the library.']);
}

function h_admin_materials_list(array $p = []): never
{
    [$where, $args] = content_filters('m', ['m.title', 'm.course_code']);
    ok(paged(
        'm.id,m.title,m.course_code,m.level,m.file_type,m.file_size,m.is_published,s.name AS school,d.name AS department',
        'materials m JOIN schools s ON s.id=m.school_id JOIN departments d ON d.id=m.department_id',
        $where, $args, 'm.created_at DESC, m.id DESC',
        fn($r) => ['is_published' => (bool)$r['is_published']] + $r
    ));
}

function h_admin_payments_list(array $p = []): never
{
    $where = [];
    $args = [];
    if (in_array(gp('status'), ['pending', 'success', 'failed'], true)) { $where[] = 'r.status=?'; $args[] = gp('status'); }
    add_search($where, $args, ['u.name', 'u.email', 'r.reference']);
    ok(paged(
        'r.*, u.name AS user_name, u.email, p.name AS plan_name',
        'payment_requests r JOIN users u ON u.id=r.user_id JOIN plans p ON p.id=r.plan_id',
        $where, $args, 'r.created_at DESC, r.id DESC',
        fn($r) => payment_view($r) + ['user_name' => $r['user_name'], 'email' => $r['email'], 'gateway_response' => $r['gateway_response']]
    ));
}

function h_admin_plans_list(array $p = []): never
{
    ok(paged('id,name,description,price,duration_days,is_active', 'plans', [], [], 'price, id',
        fn($r) => ['price' => (float)$r['price'], 'duration_days' => (int)$r['duration_days'], 'is_active' => (bool)$r['is_active']] + $r));
}

function h_admin_schools_list(array $p = []): never
{
    $where = [];
    $args = [];
    add_search($where, $args, ['s.name', 's.short_name']);
    if (gp('unverified') === '1') {
        $where[] = '(s.is_verified=0 OR EXISTS(SELECT 1 FROM departments x WHERE x.school_id=s.id AND x.is_verified=0))';
    }
    ok(paged(
        's.id,s.name,s.short_name,s.is_active,s.is_verified,(SELECT COUNT(*) FROM departments d WHERE d.school_id=s.id) AS departments,
         (SELECT COUNT(*) FROM departments d WHERE d.school_id=s.id AND d.is_verified=0) AS unverified_departments',
        'schools s', $where, $args, 's.is_verified, s.name',
        fn($r) => ['id' => (int)$r['id'], 'is_active' => (bool)$r['is_active'], 'is_verified' => (bool)$r['is_verified'],
            'departments' => (int)$r['departments'], 'unverified_departments' => (int)$r['unverified_departments']] + $r
    ));
}

function h_admin_departments_list(array $p = []): never
{
    $school = (int)gp('school_id');
    if (!$school) {
        fail(422, 'Choose an institution to see its departments.');
    }
    $where = ['d.school_id=?'];
    $args = [$school];
    add_search($where, $args, ['d.name']);
    ok(paged('d.id,d.school_id,d.name,d.is_active,d.is_verified', 'departments d', $where, $args, 'd.is_verified, d.name',
        fn($r) => ['id' => (int)$r['id'], 'is_active' => (bool)$r['is_active'], 'is_verified' => (bool)$r['is_verified']] + $r));
}

function h_admin_school_update(array $p): never
{
    if (inp('name') === '') {
        fail(422, 'Institution name is required.');
    }
    try {
        db()->prepare('UPDATE schools SET name=?, short_name=? WHERE id=?')->execute([inp('name'), inp('short_name'), (int)$p['id']]);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') { fail(409, 'Another institution already has that name.'); }
        throw $e;
    }
    audit('school.update', 'school:' . (int)$p['id'], inp('name'));
    ok(['message' => 'Institution updated.']);
}

function h_admin_department_update(array $p): never
{
    if (inp('name') === '') {
        fail(422, 'Department name is required.');
    }
    try {
        db()->prepare('UPDATE departments SET name=? WHERE id=?')->execute([inp('name'), (int)$p['id']]);
    } catch (PDOException $e) {
        if ($e->getCode() === '23000') { fail(409, 'That institution already has a department with this name.'); }
        throw $e;
    }
    audit('department.update', 'department:' . (int)$p['id'], inp('name'));
    ok(['message' => 'Department updated.']);
}

function h_admin_users_list(array $p = []): never
{
    $where = [];
    $args = [];
    add_eq($where, $args, 'school_id', 'u.school_id');
    add_eq($where, $args, 'department_id', 'u.department_id');
    if (in_array(gp('role'), ['student', 'admin'], true)) { $where[] = 'u.role=?'; $args[] = gp('role'); }
    add_search($where, $args, ['u.name', 'u.email']);
    ok(paged(
        'u.id,u.name,u.email,u.role,u.level,u.is_active,u.created_at,s.name AS school,d.name AS department',
        'users u LEFT JOIN schools s ON s.id=u.school_id LEFT JOIN departments d ON d.id=u.department_id',
        $where, $args, 'u.created_at DESC, u.id DESC',
        fn($r) => ['id' => (int)$r['id'], 'is_active' => (bool)$r['is_active']] + $r
    ));
}

function h_admin_user_reset_code(array $p): never
{
    $q = db()->prepare('SELECT id,email FROM users WHERE id=?');
    $q->execute([(int)$p['id']]);
    $user = $q->fetch();
    if (!$user) {
        fail(404, 'User not found.');
    }
    $code = strtoupper(bin2hex(random_bytes(5)));
    db()->prepare('REPLACE INTO password_resets(user_id,code_hash,expires_at) VALUES(?,?,DATE_ADD(NOW(), INTERVAL 1 HOUR))')
        ->execute([$user['id'], hash('sha256', $code)]);
    audit('user.reset_code', 'user:' . $user['id'], $user['email']);
    ok(['code' => $code, 'email' => $user['email'], 'message' => 'Reset code created. It expires in one hour.']);
}

function h_admin_reports(array $p = []): never
{
    $status = gp('status') === 'resolved' ? 'resolved' : 'open';
    ok(paged(
        'r.id,r.reason,r.details,r.status,r.created_at,r.question_id,q.title,q.course_code,u.name AS user_name',
        'reports r JOIN questions q ON q.id=r.question_id JOIN users u ON u.id=r.user_id',
        ['r.status=?'], [$status], 'r.id DESC'
    ));
}

function h_admin_report_resolve(array $p): never
{
    $pdo = db();
    $q = $pdo->prepare("SELECT r.user_id, q.course_code FROM reports r JOIN questions q ON q.id=r.question_id WHERE r.id=? AND r.status='open'");
    $q->execute([(int)$p['id']]);
    $r = $q->fetch();
    if (!$r) {
        fail(404, 'Open report not found.');
    }
    $pdo->prepare("UPDATE reports SET status='resolved' WHERE id=?")->execute([(int)$p['id']]);
    notify((int)$r['user_id'], 'Your report was reviewed', "Thanks for flagging a {$r['course_code']} question. An administrator has checked it.");
    audit('report.resolve', 'report:' . (int)$p['id']);
    ok(['message' => 'Report resolved.']);
}

function h_admin_audit(array $p = []): never
{
    $where = [];
    $args = [];
    add_search($where, $args, ['a.action', 'a.target', 'a.details', 'u.name']);
    ok(paged('a.id,a.action,a.target,a.details,a.created_at,u.name AS user_name', 'audit_log a LEFT JOIN users u ON u.id=a.user_id',
        $where, $args, 'a.id DESC'));
}
