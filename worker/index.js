const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), {
  status,
  headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers },
})

const nowSeconds = () => Math.floor(Date.now() / 1000)
const uuid = () => crypto.randomUUID()
const encoder = new TextEncoder()
const permissionKeys = ['manage_accounts', 'manage_announcements', 'manage_schedule', 'view_monitoring', 'manage_monitoring', 'view_reports']

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin')
  const allowedOrigin = env.PAGES_ORIGIN || '*'
  const allow = allowedOrigin === '*' || origin === allowedOrigin ? (allowedOrigin === '*' ? '*' : origin) : 'null'
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  }
}

function b64url(bytes) {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/g, '')
}

function fromB64url(value) {
  const normalized = value.replaceAll('-', '+').replaceAll('_', '/')
  const binary = atob(normalized + '='.repeat((4 - normalized.length % 4) % 4))
  return Uint8Array.from(binary, (char) => char.charCodeAt(0))
}

async function digestBytes(value) {
  const bytes = await crypto.subtle.digest('SHA-256', value)
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function digest(value) {
  return digestBytes(encoder.encode(value))
}

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index)
  return difference === 0
}

async function sessionToken(payload, secret) {
  const header = b64url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const body = b64url(encoder.encode(JSON.stringify(payload)))
  const input = `${header}.${body}`
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(input))
  return `${input}.${b64url(new Uint8Array(signature))}`
}

async function verifyToken(token, secret) {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
    const valid = await crypto.subtle.verify('HMAC', key, fromB64url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`))
    if (!valid) return null
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])))
    return payload.exp > nowSeconds() ? payload : null
  } catch { return null }
}

function safeUser(row) {
  return { id: row.id, name: row.name, username: row.username, role: row.role, photoUrl: row.photo_url, active: Boolean(row.active) }
}

async function authenticate(request, env) {
  const authorization = request.headers.get('Authorization') || ''
  const match = authorization.match(/^Bearer\s+(.+)$/i)
  if (!match) return null
  const claims = await verifyToken(match[1], env.SESSION_SECRET)
  if (!claims?.sub) return null
  const account = await env.DB.prepare('SELECT id, name, username, role, photo_url, active FROM accounts WHERE id = ?').bind(claims.sub).first()
  return account?.active ? safeUser(account) : null
}

function requireRole(user, roles) {
  return user && roles.includes(user.role)
}

async function hasPermission(user, env, permission) {
  if (user.role === 'owner') return true
  const row = await env.DB.prepare('SELECT enabled FROM role_permissions WHERE role = ? AND permission = ?').bind(user.role, permission).first()
  return Boolean(row?.enabled)
}

async function requirePermission(user, env, permission) {
  if (!await hasPermission(user, env, permission)) throw new HttpError(403, 'Akses ini belum diaktifkan untuk akun Anda')
}

async function requireAnyPermission(user, env, permissions) {
  if (user.role === 'owner') return
  const allowed = await Promise.all(permissions.map((permission) => hasPermission(user, env, permission)))
  if (!allowed.some(Boolean)) throw new HttpError(403, 'Akses ini belum diaktifkan untuk akun Anda')
}

async function requestJson(request, maxLength = 32_000) {
  const length = Number(request.headers.get('Content-Length') || 0)
  if (length > maxLength) throw new HttpError(413, 'Ukuran permintaan terlalu besar')
  try { return await request.json() } catch { throw new HttpError(400, 'Format JSON tidak valid') }
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

function jakartaDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  return `${parts.find((part) => part.type === 'year').value}-${parts.find((part) => part.type === 'month').value}-${parts.find((part) => part.type === 'day').value}`
}

function validRole(role) { return ['owner', 'admin', 'petugas'].includes(role) }
function validCredential(value) { return typeof value === 'string' && value.length >= 5 && value.length <= 128 && !/[\u0000-\u001f\u007f]/.test(value) }
function validArea(area) { return ['mini_plaza', 'rumah_dinas'].includes(area) }
function validPriority(priority) { return ['mendesak', 'utama', 'hari_ini', 'info_umum'].includes(priority) }
function validTarget(target) { return ['semua', 'mini_plaza', 'rumah_dinas', 'grup_a', 'grup_b'].includes(target) }
function validClock(value) { return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value) }

const importedShiftDefinitions = {
  P: { label: 'Pagi', start: '09:00', end: '17:00', status: 'working' },
  S: { label: 'Siang', start: '13:00', end: '21:00', status: 'working' },
  M: { label: 'Middle', start: '11:00', end: '19:00', status: 'working' },
  X: { label: 'Libur', start: null, end: null, status: 'off' },
  AL: { label: 'Cuti', start: null, end: null, status: 'off' },
  PH: { label: 'Libur nasional', start: null, end: null, status: 'off' },
  EO: { label: 'Libur tambahan', start: null, end: null, status: 'off' },
  OL: { label: 'Libur pengganti', start: null, end: null, status: 'off' },
}

function validMonth(value) { return typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value) }
function dateInMonth(value, month) {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value) || !value.startsWith(`${month}-`)) return false
  const [year, monthNumber, day] = value.split('-').map(Number)
  return day >= 1 && day <= new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
}
function splitStatements(statements, size = 50) {
  const chunks = []
  for (let index = 0; index < statements.length; index += size) chunks.push(statements.slice(index, index + size))
  return chunks
}

async function login(request, env) {
  const body = await requestJson(request)
  const username = String(body.username || '').trim().toLowerCase()
  const password = String(body.password ?? body.pin ?? '')
  if (!username || !validCredential(password)) throw new HttpError(400, 'Nama pengguna dan password minimal 5 karakter wajib diisi')
  const now = nowSeconds()
  const attempt = await env.DB.prepare('SELECT attempts, window_started_at, locked_until FROM auth_attempts WHERE identity = ?').bind(username).first()
  if (attempt?.locked_until > now) throw new HttpError(429, 'Terlalu banyak percobaan. Coba lagi beberapa menit lagi.')
  const account = await env.DB.prepare('SELECT * FROM accounts WHERE username = ? AND active = 1').bind(username).first()
  const salt = account?.pin_salt || 'invalid-account-salt'
  const candidate = await digest(`${salt}:${password}:${env.PIN_PEPPER}`)
  if (!account || !constantTimeEqual(candidate, account.pin_hash)) {
    const windowStarted = attempt && now - attempt.window_started_at < 900 ? attempt.window_started_at : now
    const attempts = attempt && now - attempt.window_started_at < 900 ? attempt.attempts + 1 : 1
    const lockedUntil = attempts >= 8 ? now + 900 : 0
    await env.DB.prepare(`INSERT INTO auth_attempts (identity, attempts, window_started_at, locked_until) VALUES (?, ?, ?, ?)
      ON CONFLICT(identity) DO UPDATE SET attempts = excluded.attempts, window_started_at = excluded.window_started_at, locked_until = excluded.locked_until`)
      .bind(username, attempts, windowStarted, lockedUntil).run()
    throw new HttpError(401, 'Nama pengguna atau password tidak sesuai')
  }
  await env.DB.prepare('DELETE FROM auth_attempts WHERE identity = ?').bind(username).run()
  const token = await sessionToken({ sub: account.id, role: account.role, exp: now + 43_200 }, env.SESSION_SECRET)
  return json({ token, user: safeUser(account), expiresIn: 43_200 })
}

async function bootstrapOwner(request, env) {
  const expected = env.BOOTSTRAP_SECRET
  const supplied = request.headers.get('X-Bootstrap-Secret') || ''
  if (!expected || !constantTimeEqual(supplied, expected)) throw new HttpError(403, 'Bootstrap tidak diizinkan')
  const existing = await env.DB.prepare("SELECT id FROM accounts WHERE role = 'owner' LIMIT 1").first()
  if (existing) throw new HttpError(409, 'Owner sudah dibuat; bootstrap hanya dapat digunakan sekali')
  const body = await requestJson(request)
  const name = String(body.name || '').trim()
  const username = String(body.username || '').trim().toLowerCase()
  const password = String(body.password ?? body.pin ?? '')
  if (name.length < 2 || !/^[a-z0-9._-]{3,32}$/.test(username) || !validCredential(password)) {
    throw new HttpError(400, 'Nama, username (3–32 karakter), dan password minimal 5 karakter wajib valid')
  }
  const salt = b64url(crypto.getRandomValues(new Uint8Array(16)))
  const pinHash = await digest(`${salt}:${password}:${env.PIN_PEPPER}`)
  const id = uuid()
  const now = nowSeconds()
  await env.DB.prepare(`INSERT INTO accounts (id, name, username, role, pin_salt, pin_hash, active, created_at, updated_at)
    VALUES (?, ?, ?, 'owner', ?, ?, 1, ?, ?)`).bind(id, name, username, salt, pinHash, now, now).run()
  const token = await sessionToken({ sub: id, role: 'owner', exp: now + 43_200 }, env.SESSION_SECRET)
  return json({ token, user: { id, name, username, role: 'owner', photoUrl: null, active: true } }, 201)
}

async function activate(request, env) {
  const body = await requestJson(request)
  const code = String(body.code || '').trim()
  const name = String(body.name || '').trim()
  const username = String(body.username || '').trim().toLowerCase()
  const password = String(body.password ?? body.pin ?? '')
  if (!code || name.length < 2 || !/^[a-z0-9._-]{3,32}$/.test(username) || !validCredential(password)) {
    throw new HttpError(400, 'Kode, nama, username (3–32 karakter), dan password minimal 5 karakter wajib valid')
  }
  const codeHash = await digest(code)
  const activation = await env.DB.prepare('SELECT id, role FROM activation_codes WHERE code_hash = ? AND used_at IS NULL AND expires_at > ?').bind(codeHash, nowSeconds()).first()
  if (!activation) throw new HttpError(400, 'Kode aktivasi tidak valid atau sudah kedaluwarsa')
  const salt = b64url(crypto.getRandomValues(new Uint8Array(16)))
  const pinHash = await digest(`${salt}:${password}:${env.PIN_PEPPER}`)
  const accountId = uuid()
  const now = nowSeconds()
  const results = await env.DB.batch([
    env.DB.prepare('UPDATE activation_codes SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?').bind(now, activation.id, now),
    env.DB.prepare(`INSERT INTO accounts (id, name, username, role, pin_salt, pin_hash, active, created_at, updated_at)
      SELECT ?, ?, ?, ?, ?, ?, 1, ?, ? WHERE changes() = 1`)
      .bind(accountId, name, username, activation.role, salt, pinHash, now, now),
  ])
  if (!results[1]?.meta?.changes) throw new HttpError(409, 'Kode sudah digunakan atau username sudah terdaftar')
  const token = await sessionToken({ sub: accountId, role: activation.role, exp: now + 43_200 }, env.SESSION_SECRET)
  return json({ token, user: { id: accountId, name, username, role: activation.role, photoUrl: null, active: true } }, 201)
}

async function createActivation(request, env, user) {
  const body = await requestJson(request)
  const role = body.role
  if (role !== 'admin' && role !== 'petugas') throw new HttpError(400, 'Role aktivasi harus admin atau petugas')
  if (user.role === 'admin' && role !== 'petugas') throw new HttpError(403, 'Admin hanya dapat mengaktifkan akun petugas')
  const code = b64url(crypto.getRandomValues(new Uint8Array(24)))
  const id = uuid()
  const now = nowSeconds()
  await env.DB.prepare('INSERT INTO activation_codes (id, code_hash, role, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, await digest(code), role, user.id, now + 86_400, now).run()
  return json({ id, code, role, expiresAt: now + 86_400 }, 201)
}

async function listTasks(url, env, user) {
  const date = url.searchParams.get('date') || jakartaDate()
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50))
  const before = url.searchParams.get('before')
  const params = [date]
  let query = `SELECT t.*, a.name AS assignee_name FROM daily_tasks t JOIN accounts a ON a.id = t.account_id WHERE t.work_date = ?`
  if (user.role === 'petugas') { query += ' AND t.account_id = ?'; params.push(user.id) }
  if (before) { query += ' AND t.id < ?'; params.push(before) }
  query += ' ORDER BY t.start_time, t.id LIMIT ?'
  params.push(limit)
  const result = await env.DB.prepare(query).bind(...params).all()
  return json({ items: result.results.map((task) => ({
    id: task.id, title: task.title, area: task.area === 'mini_plaza' ? 'Mini Plaza' : 'Rumah Dinas',
    assignee: task.assignee_name, accountId: task.account_id, group: task.group_name,
    time: `${task.start_time} – ${task.end_time}`, status: task.status,
  })), date, limit, nextBefore: result.results.length === limit ? result.results.at(-1).id : null })
}

async function updateTask(request, env, user, taskId) {
  const body = await requestJson(request)
  const allowed = ['Dikerjakan', 'Selesai', 'Tidak dikerjakan']
  if (!allowed.includes(body.status)) throw new HttpError(400, 'Status tugas tidak valid')
  const task = await env.DB.prepare('SELECT id, account_id FROM daily_tasks WHERE id = ?').bind(taskId).first()
  if (!task) throw new HttpError(404, 'Tugas tidak ditemukan')
  if (user.role === 'petugas' && task.account_id !== user.id) throw new HttpError(403, 'Tugas ini bukan tugas Anda')
  await env.DB.prepare('UPDATE daily_tasks SET status = ?, updated_at = ? WHERE id = ?').bind(body.status, nowSeconds(), taskId).run()
  return json({ id: taskId, status: body.status })
}

async function listAnnouncements(env, user) {
  const now = nowSeconds()
  const result = await env.DB.prepare(`SELECT id, title, body, priority, target, starts_at, created_at FROM announcements
    WHERE active = 1 AND starts_at <= ? AND (ends_at IS NULL OR ends_at > ?) ORDER BY
    CASE priority WHEN 'mendesak' THEN 0 WHEN 'utama' THEN 1 WHEN 'hari_ini' THEN 2 ELSE 3 END, created_at DESC LIMIT 50`)
    .bind(now, now).all()
  let visible = result.results
  if (user.role === 'petugas') {
    const assignments = await env.DB.prepare(`SELECT sa.area, sa.group_name FROM shift_assignments sa JOIN schedules s ON s.id = sa.schedule_id WHERE s.work_date = ? AND sa.account_id = ?`).bind(jakartaDate(), user.id).all()
    const targets = new Set(['semua', ...assignments.results.flatMap((entry) => [entry.area, `grup_${entry.group_name.toLowerCase()}`])])
    visible = result.results.filter((item) => targets.has(item.target))
  }
  return json({ items: visible.map((item) => ({ ...item, level: ({ mendesak: 'Mendesak', utama: 'Utama', hari_ini: 'Hari ini', info_umum: 'Info umum' })[item.priority], text: item.body, target: ({ semua: 'Semua tim', mini_plaza: 'Mini Plaza', rumah_dinas: 'Rumah Dinas', grup_a: 'Grup A · 12:00', grup_b: 'Grup B · 13:00' })[item.target] })) })
}

async function writeAnnouncement(request, env, user, id = null) {
  const body = await requestJson(request)
  const title = String(body.title || '').trim()
  const content = String(body.body || '').trim()
  const priority = body.priority || 'info_umum'
  const target = body.target || 'semua'
  if (!title || title.length > 140 || !content || content.length > 2000 || !validPriority(priority) || !validTarget(target)) {
    throw new HttpError(400, 'Judul, isi, prioritas, atau target pengumuman tidak valid')
  }
  const now = nowSeconds()
  const active = body.active === false ? 0 : 1
  const startsAt = Number(body.startsAt) || now
  const endsAt = Number(body.endsAt) || null
  if (id) {
    const result = await env.DB.prepare(`UPDATE announcements SET title = ?, body = ?, priority = ?, target = ?, active = ?, starts_at = ?, ends_at = ?, updated_at = ? WHERE id = ?`)
      .bind(title, content, priority, target, active, startsAt, endsAt, now, id).run()
    if (!result.meta.changes) throw new HttpError(404, 'Pengumuman tidak ditemukan')
    return json({ id, title, body: content, priority, target, active: Boolean(active) })
  }
  const newId = uuid()
  await env.DB.prepare(`INSERT INTO announcements (id, title, body, priority, target, active, starts_at, ends_at, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(newId, title, content, priority, target, active, startsAt, endsAt, user.id, now, now).run()
  return json({ id: newId, title, body: content, priority, target, active: Boolean(active) }, 201)
}

function addMinutes(clock, minutes) {
  const [hours, mins] = clock.split(':').map(Number)
  const total = (hours * 60 + mins + minutes) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

function minutesFromClock(clock) {
  const [hours, minutes] = clock.split(':').map(Number)
  return hours * 60 + minutes
}

function clockFromMinutes(total) {
  const normalized = ((total % 1440) + 1440) % 1440
  return `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`
}

async function saveSchedule(request, env, user) {
  const body = await requestJson(request)
  const workDate = String(body.date || '')
  const shiftStart = body.shiftStart || '07:00'
  const shiftEnd = body.shiftEnd || '15:00'
  const assignments = Array.isArray(body.assignments) ? body.assignments : []
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate) || !validClock(shiftStart) || !validClock(shiftEnd) || !assignments.length || assignments.length > 100) {
    throw new HttpError(400, 'Tanggal, jam shift, dan daftar staf wajib valid')
  }
  const accountIds = [...new Set(assignments.map((entry) => String(entry.accountId || '')))]
  const placeholders = accountIds.map(() => '?').join(',')
  const accounts = await env.DB.prepare(`SELECT id FROM accounts WHERE active = 1 AND role = 'petugas' AND id IN (${placeholders})`).bind(...accountIds).all()
  if (accounts.results.length !== accountIds.length) throw new HttpError(400, 'Semua petugas harus aktif')
  for (const entry of assignments) {
    if (!validArea(entry.area) || !['A', 'B'].includes(entry.group)) throw new HttpError(400, 'Area atau grup shift tidak valid')
  }
  const id = uuid()
  const now = nowSeconds()
  const scheduleInsert = env.DB.prepare(`INSERT INTO schedules (id, work_date, shift_start, shift_end, group_a_break, group_b_break, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, workDate, shiftStart, shiftEnd, '12:00', '13:00', user.id, now, now)
  const assignmentStatements = assignments.map((entry) => env.DB.prepare(`INSERT INTO shift_assignments (id, schedule_id, account_id, group_name, area)
    VALUES (?, ?, ?, ?, ?)`).bind(uuid(), id, entry.accountId, entry.group, entry.area))

  const templates = await env.DB.prepare('SELECT id, title, area FROM task_templates WHERE active = 1 ORDER BY area, title').all()
  const staffByArea = new Map()
  for (const entry of assignments) {
    if (!staffByArea.has(entry.area)) staffByArea.set(entry.area, [])
    staffByArea.get(entry.area).push(entry)
  }
  const taskStatements = []
  const nextSlot = { mini_plaza: 0, rumah_dinas: 0 }
  for (const template of templates.results) {
    const staff = staffByArea.get(template.area) || []
    if (!staff.length) continue
    const slot = nextSlot[template.area]++
    const assigned = staff[slot % staff.length]
    let startMinutes = minutesFromClock(shiftStart) + slot * 90
    const breakStart = assigned.group === 'A' ? 12 * 60 : 13 * 60
    if (startMinutes < breakStart + 60 && startMinutes + 90 > breakStart) startMinutes = breakStart + 60
    const start = clockFromMinutes(startMinutes)
    taskStatements.push(env.DB.prepare(`INSERT INTO daily_tasks (id, work_date, title, area, account_id, group_name, start_time, end_time, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Belum mulai', ?, ?)`)
      .bind(uuid(), workDate, template.title, template.area, assigned.accountId, assigned.group, start, clockFromMinutes(startMinutes + 90), now, now))
  }
  try {
    await env.DB.batch([scheduleInsert, ...assignmentStatements, ...taskStatements])
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) throw new HttpError(409, 'Jadwal tanggal tersebut sudah dibuat')
    throw error
  }
  return json({ id, date: workDate, assignments: assignments.length, tasksCreated: taskStatements.length, breaks: { A: '12:00', B: '13:00' } }, 201)
}

async function getSchedule(url, env) {
  const date = url.searchParams.get('date') || jakartaDate()
  const schedule = await env.DB.prepare('SELECT * FROM schedules WHERE work_date = ?').bind(date).first()
  if (!schedule) return json({ schedule: null, groups: [] })
  const result = await env.DB.prepare(`SELECT sa.group_name, sa.area, a.id AS account_id, a.name FROM shift_assignments sa
    JOIN accounts a ON a.id = sa.account_id WHERE sa.schedule_id = ? ORDER BY sa.group_name, a.name`).bind(schedule.id).all()
  return json({ schedule: { date, shiftStart: schedule.shift_start, shiftEnd: schedule.shift_end, breaks: { A: schedule.group_a_break, B: schedule.group_b_break } }, groups: result.results.map((entry) => ({ group: entry.group_name, area: entry.area, accountId: entry.account_id, name: entry.name })) })
}

async function listImportedSchedule(url, env, user) {
  const month = url.searchParams.get('month') || jakartaDate().slice(0, 7)
  if (!validMonth(month)) throw new HttpError(400, 'Bulan jadwal tidak valid')
  const imported = await env.DB.prepare(`SELECT id, work_month, source_name, status, created_at, published_at
    FROM schedule_imports WHERE work_month = ? AND status = 'published' ORDER BY published_at DESC LIMIT 1`).bind(month).first()
  if (!imported) return json({ import: null, items: [] })
  const params = [imported.id]
  let query = `SELECT s.work_date, s.account_id, a.name, a.role, s.position, s.shift_code, s.shift_label,
    s.shift_start, s.shift_end, s.status
    FROM staff_daily_shifts s JOIN accounts a ON a.id = s.account_id
    WHERE s.import_id = ?`
  if (user.role === 'petugas') { query += ' AND s.account_id = ?'; params.push(user.id) }
  query += ' ORDER BY s.work_date, a.name'
  const result = await env.DB.prepare(query).bind(...params).all()
  return json({ import: imported, items: result.results.map((item) => ({ ...item, group: item.shift_code === 'S' ? 'B' : 'A' })) })
}

async function importMonthlySchedule(request, env, user) {
  const body = await requestJson(request, 2_000_000)
  const month = String(body.month || '')
  const sourceName = String(body.sourceName || 'Jadwal Excel').slice(0, 200)
  const rows = Array.isArray(body.rows) ? body.rows : []
  if (!validMonth(month) || !rows.length || rows.length > 5000) throw new HttpError(400, 'Bulan dan isi jadwal wajib valid')

  const seen = new Set()
  const accountIds = [...new Set(rows.map((row) => String(row.accountId || '')))]
  if (accountIds.some((id) => !id)) throw new HttpError(400, 'Semua baris jadwal harus memiliki akun')
  const placeholders = accountIds.map(() => '?').join(',')
  const accountResult = await env.DB.prepare(`SELECT id, name, role, active FROM accounts WHERE active = 1 AND id IN (${placeholders})`).bind(...accountIds).all()
  const accounts = new Map(accountResult.results.map((account) => [account.id, account]))
  if (accounts.size !== accountIds.length) throw new HttpError(400, 'Ada akun jadwal yang tidak aktif atau tidak ditemukan')

  const normalizedRows = rows.map((row) => {
    const accountId = String(row.accountId)
    const date = String(row.date || '')
    const code = String(row.code || '').toUpperCase()
    const definition = importedShiftDefinitions[code]
    const key = `${date}:${accountId}`
    if (!dateInMonth(date, month) || !definition || seen.has(key)) throw new HttpError(400, 'Tanggal, kode shift, atau data ganda pada jadwal tidak valid')
    seen.add(key)
    return { accountId, date, code, position: String(row.position || '').slice(0, 100), definition }
  })

  const oldTasks = await env.DB.prepare(`SELECT t.id, t.status FROM schedule_task_sources x
    JOIN daily_tasks t ON t.id = x.task_id JOIN schedule_imports i ON i.id = x.import_id
    WHERE i.work_month = ? AND i.status = 'published'`).bind(month).all()
  const cleanup = []
  oldTasks.results.filter((task) => task.status !== 'Selesai').forEach((task) => {
    cleanup.push(env.DB.prepare('DELETE FROM schedule_task_sources WHERE task_id = ?').bind(task.id))
    cleanup.push(env.DB.prepare('DELETE FROM daily_tasks WHERE id = ?').bind(task.id))
  })
  for (const chunk of splitStatements(cleanup)) if (chunk.length) await env.DB.batch(chunk)

  const now = nowSeconds()
  const importId = uuid()
  await env.DB.prepare(`UPDATE schedule_imports SET status = 'archived' WHERE work_month = ? AND status = 'published'`).bind(month).run()
  await env.DB.prepare(`INSERT INTO schedule_imports (id, work_month, source_name, status, created_by, created_at, published_at)
    VALUES (?, ?, ?, 'published', ?, ?, ?)`).bind(importId, month, sourceName, user.id, now, now).run()

  const shiftStatements = normalizedRows.map((row) => env.DB.prepare(`INSERT INTO staff_daily_shifts
    (id, import_id, work_date, account_id, position, shift_code, shift_label, shift_start, shift_end, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(import_id, work_date, account_id) DO UPDATE SET position = excluded.position, shift_code = excluded.shift_code,
      shift_label = excluded.shift_label, shift_start = excluded.shift_start, shift_end = excluded.shift_end, status = excluded.status`)
    .bind(uuid(), importId, row.date, row.accountId, row.position, row.code, row.definition.label, row.definition.start, row.definition.end, row.definition.status))
  for (const chunk of splitStatements(shiftStatements)) await env.DB.batch(chunk)

  const templates = await env.DB.prepare('SELECT id, title, area FROM task_templates WHERE active = 1 ORDER BY area, title').all()
  const taskStatements = []
  const sourceStatements = []
  let tasksCreated = 0
  let tasksUpdated = 0
  const dates = [...new Set(normalizedRows.map((row) => row.date))].sort()
  for (const date of dates) {
    const working = normalizedRows.filter((row) => row.date === date && row.definition.status === 'working' && accounts.get(row.accountId)?.role === 'petugas')
    if (!working.length) continue
    const existing = await env.DB.prepare('SELECT id, title, account_id, status FROM daily_tasks WHERE work_date = ?').bind(date).all()
    const existingMap = new Map(existing.results.map((task) => [`${task.title}:${task.account_id}`, task]))
    const nextSlot = { mini_plaza: 0, rumah_dinas: 0 }
    for (const template of templates.results) {
      const slot = nextSlot[template.area]++
      const assigned = working[slot % working.length]
      const startMinutes = minutesFromClock(assigned.definition.start) + slot * 90
      const start = clockFromMinutes(startMinutes)
      const end = clockFromMinutes(startMinutes + 90)
      const key = `${template.title}:${assigned.accountId}`
      const previous = existingMap.get(key)
      const taskId = previous?.id || uuid()
      if (previous) {
        taskStatements.push(env.DB.prepare(`UPDATE daily_tasks SET area = ?, group_name = ?, start_time = ?, end_time = ?, updated_at = ? WHERE id = ?`)
          .bind(template.area, assigned.code === 'S' ? 'B' : 'A', start, end, now, taskId))
        tasksUpdated += 1
      } else {
        taskStatements.push(env.DB.prepare(`INSERT INTO daily_tasks
          (id, work_date, title, area, account_id, group_name, start_time, end_time, status, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Belum mulai', ?, ?)`)
          .bind(taskId, date, template.title, template.area, assigned.accountId, assigned.code === 'S' ? 'B' : 'A', start, end, now, now))
        tasksCreated += 1
      }
      sourceStatements.push(env.DB.prepare(`INSERT INTO schedule_task_sources (task_id, import_id) VALUES (?, ?)
        ON CONFLICT(task_id) DO UPDATE SET import_id = excluded.import_id`).bind(taskId, importId))
    }
  }
  for (const chunk of splitStatements(taskStatements)) if (chunk.length) await env.DB.batch(chunk)
  for (const chunk of splitStatements(sourceStatements)) if (chunk.length) await env.DB.batch(chunk)

  return json({ importId, month, rows: normalizedRows.length, workingRows: normalizedRows.filter((row) => row.definition.status === 'working').length, tasksCreated, tasksUpdated }, 201)
}

async function updateSchedule(request, env, user, date) {
  const body = await requestJson(request)
  const shiftStart = body.shiftStart || '07:00'
  const shiftEnd = body.shiftEnd || '15:00'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !validClock(shiftStart) || !validClock(shiftEnd)) throw new HttpError(400, 'Tanggal dan jam shift wajib valid')
  const result = await env.DB.prepare('UPDATE schedules SET shift_start = ?, shift_end = ?, updated_at = ? WHERE work_date = ?').bind(shiftStart, shiftEnd, nowSeconds(), date).run()
  if (!result.meta.changes) throw new HttpError(404, 'Jadwal tidak ditemukan')
  return getSchedule(new URL(`https://hk-ops.local/api/schedules?date=${date}`), env)
}

async function getMonitoring(url, env) {
  const date = url.searchParams.get('date') || jakartaDate()
  const [tasks, staff, checks] = await Promise.all([
    env.DB.prepare(`SELECT area, status, COUNT(*) AS count FROM daily_tasks WHERE work_date = ? GROUP BY area, status`).bind(date).all(),
    env.DB.prepare(`SELECT a.id, a.name, sa.group_name, sa.area FROM shift_assignments sa JOIN schedules s ON s.id = sa.schedule_id JOIN accounts a ON a.id = sa.account_id WHERE s.work_date = ? AND a.active = 1 ORDER BY sa.area, a.name`).bind(date).all(),
    env.DB.prepare(`SELECT area, zone, score, status, notes, checked_at FROM area_checks WHERE id IN (SELECT id FROM area_checks ac WHERE checked_at = (SELECT MAX(checked_at) FROM area_checks newer WHERE newer.area = ac.area AND newer.zone = ac.zone)) ORDER BY area, zone`).all(),
  ])
  const unfinished = tasks.results.filter((entry) => entry.status !== 'Selesai').reduce((total, entry) => total + entry.count, 0)
  const total = tasks.results.reduce((sum, entry) => sum + entry.count, 0)
  const done = tasks.results.filter((entry) => entry.status === 'Selesai').reduce((sum, entry) => sum + entry.count, 0)
  const cleanliness = checks.results.length ? Math.round(checks.results.reduce((sum, entry) => sum + entry.score, 0) / checks.results.length) : null
  return json({ date, unfinished, taskCount: total, completed: done, cleanliness, staffOnDuty: staff.results, checks: checks.results, taskBreakdown: tasks.results })
}

async function saveAreaCheck(request, env, user) {
  const body = await requestJson(request)
  const area = body.area
  const zone = String(body.zone || '').trim()
  const score = Number(body.score)
  if (!validArea(area) || !zone || zone.length > 100 || !Number.isInteger(score) || score < 0 || score > 100) throw new HttpError(400, 'Area, zona, dan nilai 0–100 wajib valid')
  const status = score >= 85 ? 'bersih' : score >= 50 ? 'pengecekan' : 'belum_dicek'
  const id = uuid()
  await env.DB.prepare('INSERT INTO area_checks (id, area, zone, score, status, notes, checked_by, checked_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, area, zone, score, status, String(body.notes || '').slice(0, 1000), user.id, nowSeconds()).run()
  return json({ id, area, zone, score, status }, 201)
}

async function uploadReport(request, env, user) {
  if (!env.PHOTOS) throw new HttpError(503, 'Penyimpanan foto belum diaktifkan. Hubungkan Cloudflare R2 terlebih dahulu.')
  const form = await request.formData()
  const photo = form.get('photo')
  const taskId = String(form.get('taskId') || '')
  const location = String(form.get('location') || '')
  if (!(photo instanceof File) || photo.type !== 'image/jpeg' || photo.size < 4 || photo.size > 8 * 1024 * 1024) throw new HttpError(400, 'Foto wajib berupa JPEG maksimal 8 MB')
  const task = await env.DB.prepare('SELECT id, account_id, area, status FROM daily_tasks WHERE id = ?').bind(taskId).first()
  if (!task) throw new HttpError(404, 'Tugas tidak ditemukan')
  if (user.role === 'petugas' && task.account_id !== user.id) throw new HttpError(403, 'Tugas ini bukan tugas Anda')
  const buffer = await photo.arrayBuffer()
  const signature = new Uint8Array(buffer)
  if (signature[0] !== 0xff || signature[1] !== 0xd8 || signature.at(-2) !== 0xff || signature.at(-1) !== 0xd9) throw new HttpError(400, 'Konten foto bukan JPEG yang valid')
  const imageHash = await digestBytes(buffer)
  const key = `reports/${jakartaDate()}/${task.id}/${uuid()}.jpg`
  const reportId = uuid()
  const now = nowSeconds()
  const coords = location.match(/^(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?)$/)
  const rawLatitude = coords ? Number(coords[1]) : null
  const rawLongitude = coords ? Number(coords[2]) : null
  const validLocation = rawLatitude !== null && rawLongitude !== null && Math.abs(rawLatitude) <= 90 && Math.abs(rawLongitude) <= 180
  const latitude = validLocation ? rawLatitude : null
  const longitude = validLocation ? rawLongitude : null
  await env.PHOTOS.put(key, buffer, { httpMetadata: { contentType: photo.type }, customMetadata: { taskId, reportId, uploadedBy: user.id, imageHash } })
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO reports (id, task_id, account_id, area, object_key, image_hash, latitude, longitude, captured_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(reportId, task.id, user.id, task.area, key, imageHash, latitude, longitude, now, now),
      env.DB.prepare(`UPDATE daily_tasks SET status = 'Selesai', updated_at = ? WHERE id = ?`).bind(now, task.id),
    ])
  } catch (error) {
    await env.PHOTOS.delete(key)
    throw error
  }
  return json({ id: reportId, taskId, status: 'Selesai', imageHash, createdAt: now }, 201)
}

async function listReports(url, env, user) {
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 30))
  const before = url.searchParams.get('before')
  const filters = []
  const params = []
  if (user.role === 'petugas') { filters.push('r.account_id = ?'); params.push(user.id) }
  if (before) { filters.push('r.id < ?'); params.push(before) }
  const where = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
  params.push(limit)
  const result = await env.DB.prepare(`SELECT r.id, r.task_id, r.area, r.latitude, r.longitude, r.captured_at, a.name AS staff_name, t.title
    FROM reports r JOIN accounts a ON a.id = r.account_id JOIN daily_tasks t ON t.id = r.task_id ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT ?`).bind(...params).all()
  return json({ items: result.results.map((item) => ({ ...item, area: item.area === 'mini_plaza' ? 'Mini Plaza' : 'Rumah Dinas', photoUrl: `/api/reports/${item.id}/photo` })), limit, nextBefore: result.results.length === limit ? result.results.at(-1).id : null })
}

async function readReportPhoto(env, user, reportId) {
  if (!env.PHOTOS) throw new HttpError(503, 'Penyimpanan foto belum diaktifkan. Hubungkan Cloudflare R2 terlebih dahulu.')
  const report = await env.DB.prepare('SELECT account_id, object_key FROM reports WHERE id = ?').bind(reportId).first()
  if (!report) throw new HttpError(404, 'Foto laporan tidak ditemukan')
  if (user.role === 'petugas' && report.account_id !== user.id) throw new HttpError(403, 'Anda tidak dapat melihat laporan ini')
  const object = await env.PHOTOS.get(report.object_key)
  if (!object) throw new HttpError(404, 'Foto sudah tidak tersedia')
  const headers = new Headers()
  object.writeHttpMetadata(headers)
  headers.set('Cache-Control', 'private, max-age=300')
  headers.set('ETag', object.httpEtag)
  return new Response(object.body, { headers })
}

async function listAccounts(url, env) {
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 50))
  const before = url.searchParams.get('before')
  const query = before
    ? env.DB.prepare('SELECT id, name, username, role, photo_url, active, created_at FROM accounts WHERE id > ? ORDER BY id LIMIT ?').bind(before, limit)
    : env.DB.prepare('SELECT id, name, username, role, photo_url, active, created_at FROM accounts ORDER BY id LIMIT ?').bind(limit)
  const result = await query.all()
  return json({ items: result.results.map(safeUser), limit, nextBefore: result.results.length === limit ? result.results.at(-1).id : null })
}

async function updateAccount(request, env, user, accountId) {
  const body = await requestJson(request)
  const account = await env.DB.prepare('SELECT id, name, username, role, active FROM accounts WHERE id = ?').bind(accountId).first()
  if (!account) throw new HttpError(404, 'Akun tidak ditemukan')
  if (account.role === 'owner' && account.id !== user.id) throw new HttpError(403, 'Akun Owner dilindungi')
  const name = body.name === undefined ? account.name : String(body.name).trim()
  const username = body.username === undefined ? account.username : String(body.username).trim().toLowerCase()
  const role = body.role === undefined ? account.role : body.role
  const active = body.active === undefined ? account.active : body.active === false ? 0 : 1
  const keepOwnerRole = account.role === 'owner' && account.id === user.id && role === 'owner'
  const password = body.password === undefined && body.pin === undefined || body.password === '' && body.pin === '' ? null : String(body.password ?? body.pin)
  if (name.length < 2 || name.length > 100 || !/^[a-z0-9._-]{3,32}$/.test(username) || !validRole(role) || (role === 'owner' && !keepOwnerRole) || (password !== null && !validCredential(password))) {
    throw new HttpError(400, 'Nama, username, atau role akun tidak valid')
  }
  if (user.role !== 'owner' && role !== account.role) throw new HttpError(403, 'Hanya Owner yang dapat mengubah role akun')
  if (account.id === user.id && !active) throw new HttpError(400, 'Anda tidak dapat menonaktifkan akun sendiri')
  try {
    if (password !== null) {
      const pinSalt = b64url(crypto.getRandomValues(new Uint8Array(16)))
      const pinHash = await digest(`${pinSalt}:${password}:${env.PIN_PEPPER}`)
      await env.DB.prepare('UPDATE accounts SET name = ?, username = ?, role = ?, active = ?, pin_salt = ?, pin_hash = ?, updated_at = ? WHERE id = ?')
        .bind(name, username, role, active, pinSalt, pinHash, nowSeconds(), accountId).run()
    } else {
      await env.DB.prepare('UPDATE accounts SET name = ?, username = ?, role = ?, active = ?, updated_at = ? WHERE id = ?')
        .bind(name, username, role, active, nowSeconds(), accountId).run()
    }
  } catch (error) {
    if (String(error.message).includes('UNIQUE')) throw new HttpError(409, 'Username sudah digunakan')
    throw error
  }
  return json({ id: accountId, name, username, role, active: Boolean(active) })
}

async function getRolePermissions(env) {
  const result = await env.DB.prepare('SELECT role, permission, enabled FROM role_permissions ORDER BY role, permission').all()
  const roles = { owner: permissionKeys, admin: [], petugas: [] }
  for (const row of result.results) {
    if (row.role !== 'owner' && row.enabled) roles[row.role].push(row.permission)
  }
  return json({ roles, options: permissionKeys })
}

async function setRolePermissions(request, env, role) {
  if (!['admin', 'petugas'].includes(role)) throw new HttpError(400, 'Hak akses Owner tidak dapat diubah')
  const body = await requestJson(request)
  const selected = [...new Set(body.permissions || [])]
  if (selected.some((permission) => !permissionKeys.includes(permission))) throw new HttpError(400, 'Daftar permission tidak valid')
  const now = nowSeconds()
  await env.DB.batch(permissionKeys.map((permission) => env.DB.prepare(`INSERT INTO role_permissions (role, permission, enabled, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(role, permission) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`)
    .bind(role, permission, selected.includes(permission) ? 1 : 0, now)))
  return getRolePermissions(env)
}

async function route(request, env) {
  const url = new URL(request.url)
  const path = url.pathname.replace(/\/$/, '') || '/'
  const method = request.method.toUpperCase()
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(request, env) })
  if (method === 'GET' && path === '/api/health') return json({ status: 'ok', service: 'hk-ops-api', time: nowSeconds() })
  if (method === 'POST' && path === '/api/auth/login') return login(request, env)
  if (method === 'POST' && path === '/api/auth/activate') return activate(request, env)
  if (method === 'POST' && path === '/api/auth/bootstrap') return bootstrapOwner(request, env)

  const user = await authenticate(request, env)
  if (!user) throw new HttpError(401, 'Sesi tidak valid atau sudah kedaluwarsa')
  if (method === 'GET' && path === '/api/auth/me') return json({ user })
  if (method === 'GET' && path === '/api/settings/permissions') return getRolePermissions(env)
  if (method === 'PUT' && path.startsWith('/api/settings/permissions/') && user.role === 'owner') return setRolePermissions(request, env, path.split('/').at(-1))
  if (method === 'GET' && path === '/api/tasks') return listTasks(url, env, user)
  if (method === 'PATCH' && path.startsWith('/api/tasks/')) return updateTask(request, env, user, path.split('/').at(-1))
  if (method === 'GET' && path === '/api/announcements') return listAnnouncements(env, user)
  if (method === 'POST' && path === '/api/announcements') { await requirePermission(user, env, 'manage_announcements'); return writeAnnouncement(request, env, user) }
  if (['PUT', 'PATCH'].includes(method) && path.startsWith('/api/announcements/')) { await requirePermission(user, env, 'manage_announcements'); return writeAnnouncement(request, env, user, path.split('/').at(-1)) }
  if (method === 'DELETE' && path.startsWith('/api/announcements/')) {
    await requirePermission(user, env, 'manage_announcements')
    const id = path.split('/').at(-1)
    const result = await env.DB.prepare('UPDATE announcements SET active = 0, updated_at = ? WHERE id = ?').bind(nowSeconds(), id).run()
    if (!result.meta.changes) throw new HttpError(404, 'Pengumuman tidak ditemukan')
    return new Response(null, { status: 204 })
  }
  if (method === 'GET' && path === '/api/schedules') return getSchedule(url, env)
  if (method === 'POST' && path === '/api/schedules') { await requirePermission(user, env, 'manage_schedule'); return saveSchedule(request, env, user) }
  if (method === 'PUT' && path.startsWith('/api/schedules/')) { await requirePermission(user, env, 'manage_schedule'); return updateSchedule(request, env, user, path.split('/').at(-1)) }
  if (method === 'GET' && path === '/api/schedule-imports') return listImportedSchedule(url, env, user)
  if (method === 'POST' && path === '/api/schedule-imports') { await requirePermission(user, env, 'manage_schedule'); return importMonthlySchedule(request, env, user) }
  if (method === 'GET' && path === '/api/monitoring') { await requirePermission(user, env, 'view_monitoring'); return getMonitoring(url, env) }
  if (method === 'POST' && path === '/api/area-checks') { await requirePermission(user, env, 'manage_monitoring'); return saveAreaCheck(request, env, user) }
  if (method === 'GET' && path === '/api/reports') { await requirePermission(user, env, 'view_reports'); return listReports(url, env, user) }
  if (method === 'POST' && path === '/api/reports') return uploadReport(request, env, user)
  if (method === 'GET' && /^\/api\/reports\/[^/]+\/photo$/.test(path)) { await requirePermission(user, env, 'view_reports'); return readReportPhoto(env, user, path.split('/')[3]) }
  if (method === 'GET' && path === '/api/accounts') { await requireAnyPermission(user, env, ['manage_accounts', 'manage_schedule']); return listAccounts(url, env) }
  if (method === 'POST' && path === '/api/accounts/activation-codes') { await requirePermission(user, env, 'manage_accounts'); return createActivation(request, env, user) }
  if (method === 'PATCH' && path.startsWith('/api/accounts/')) { await requirePermission(user, env, 'manage_accounts'); return updateAccount(request, env, user, path.split('/').at(-1)) }
  throw new HttpError(404, 'Endpoint tidak ditemukan')
}

export default {
  async fetch(request, env) {
    try {
      const response = await route(request, env)
      const headers = new Headers(response.headers)
      for (const [key, value] of Object.entries(corsHeaders(request, env))) headers.set(key, value)
      headers.set('X-Content-Type-Options', 'nosniff')
      headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      if (status === 500) console.error('HK Ops Worker error:', error)
      const headers = corsHeaders(request, env)
      return json({ error: status === 500 ? 'Terjadi kesalahan pada server' : error.message }, status, headers)
    }
  },
}
