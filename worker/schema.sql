PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  username TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'petugas')),
  pin_salt TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  photo_url TEXT,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'petugas')),
  permission TEXT NOT NULL CHECK (permission IN ('manage_accounts', 'manage_announcements', 'manage_schedule', 'view_monitoring', 'manage_monitoring', 'view_reports')),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (role, permission)
);

INSERT OR IGNORE INTO role_permissions (role, permission, enabled, updated_at) VALUES
  ('owner', 'manage_accounts', 1, unixepoch()),
  ('owner', 'manage_announcements', 1, unixepoch()),
  ('owner', 'manage_schedule', 1, unixepoch()),
  ('owner', 'view_monitoring', 1, unixepoch()),
  ('owner', 'manage_monitoring', 1, unixepoch()),
  ('owner', 'view_reports', 1, unixepoch()),
  ('admin', 'manage_accounts', 1, unixepoch()),
  ('admin', 'manage_announcements', 1, unixepoch()),
  ('admin', 'manage_schedule', 1, unixepoch()),
  ('admin', 'view_monitoring', 1, unixepoch()),
  ('admin', 'manage_monitoring', 1, unixepoch()),
  ('admin', 'view_reports', 1, unixepoch()),
  ('petugas', 'manage_accounts', 0, unixepoch()),
  ('petugas', 'manage_announcements', 0, unixepoch()),
  ('petugas', 'manage_schedule', 0, unixepoch()),
  ('petugas', 'view_monitoring', 0, unixepoch()),
  ('petugas', 'manage_monitoring', 0, unixepoch()),
  ('petugas', 'view_reports', 1, unixepoch());

CREATE TABLE IF NOT EXISTS activation_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'petugas')),
  created_by TEXT NOT NULL REFERENCES accounts(id),
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  priority TEXT NOT NULL CHECK (priority IN ('mendesak', 'utama', 'hari_ini', 'info_umum')),
  target TEXT NOT NULL CHECK (target IN ('semua', 'mini_plaza', 'rumah_dinas', 'grup_a', 'grup_b')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  starts_at INTEGER NOT NULL,
  ends_at INTEGER,
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS schedules (
  id TEXT PRIMARY KEY,
  work_date TEXT NOT NULL UNIQUE,
  shift_start TEXT NOT NULL,
  shift_end TEXT NOT NULL,
  group_a_break TEXT NOT NULL DEFAULT '12:00',
  group_b_break TEXT NOT NULL DEFAULT '13:00',
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule_imports (
  id TEXT PRIMARY KEY,
  work_month TEXT NOT NULL,
  source_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published' CHECK (status IN ('published', 'archived')),
  created_by TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL,
  published_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS staff_daily_shifts (
  id TEXT PRIMARY KEY,
  import_id TEXT NOT NULL REFERENCES schedule_imports(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  position TEXT,
  shift_code TEXT NOT NULL CHECK (shift_code IN ('P', 'S', 'M', 'X', 'AL', 'PH', 'EO', 'OL')),
  shift_label TEXT NOT NULL,
  shift_start TEXT,
  shift_end TEXT,
  status TEXT NOT NULL CHECK (status IN ('working', 'off')),
  UNIQUE (import_id, work_date, account_id)
);

CREATE TABLE IF NOT EXISTS shift_assignments (
  id TEXT PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES schedules(id) ON DELETE CASCADE,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  group_name TEXT NOT NULL CHECK (group_name IN ('A', 'B')),
  area TEXT NOT NULL CHECK (area IN ('mini_plaza', 'rumah_dinas')),
  UNIQUE (schedule_id, account_id)
);

CREATE TABLE IF NOT EXISTS task_templates (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  area TEXT NOT NULL CHECK (area IN ('mini_plaza', 'rumah_dinas')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_tasks (
  id TEXT PRIMARY KEY,
  work_date TEXT NOT NULL,
  title TEXT NOT NULL,
  area TEXT NOT NULL CHECK (area IN ('mini_plaza', 'rumah_dinas')),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  group_name TEXT NOT NULL CHECK (group_name IN ('A', 'B')),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Belum mulai' CHECK (status IN ('Belum mulai', 'Dikerjakan', 'Selesai', 'Tidak dikerjakan')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS schedule_task_sources (
  task_id TEXT PRIMARY KEY REFERENCES daily_tasks(id) ON DELETE CASCADE,
  import_id TEXT NOT NULL REFERENCES schedule_imports(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES daily_tasks(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  area TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  image_hash TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  captured_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS area_checks (
  id TEXT PRIMARY KEY,
  area TEXT NOT NULL CHECK (area IN ('mini_plaza', 'rumah_dinas')),
  zone TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  status TEXT NOT NULL CHECK (status IN ('bersih', 'pengecekan', 'belum_dicek')),
  notes TEXT,
  checked_by TEXT NOT NULL REFERENCES accounts(id),
  checked_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_attempts (
  identity TEXT PRIMARY KEY,
  attempts INTEGER NOT NULL DEFAULT 0,
  window_started_at INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_announcements_active ON announcements(active, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_assignments_account ON shift_assignments(account_id, schedule_id);
CREATE INDEX IF NOT EXISTS idx_tasks_date_status ON daily_tasks(work_date, status);
CREATE INDEX IF NOT EXISTS idx_tasks_account_date ON daily_tasks(account_id, work_date);
CREATE INDEX IF NOT EXISTS idx_schedule_imports_month ON schedule_imports(work_month, status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_staff_daily_shifts_date ON staff_daily_shifts(work_date, account_id);
CREATE INDEX IF NOT EXISTS idx_staff_daily_shifts_import ON staff_daily_shifts(import_id, work_date);
CREATE INDEX IF NOT EXISTS idx_schedule_task_sources_import ON schedule_task_sources(import_id);
CREATE INDEX IF NOT EXISTS idx_reports_account_time ON reports(account_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_area_checks_area_time ON area_checks(area, checked_at DESC);

INSERT OR IGNORE INTO task_templates (id, title, area, active, created_at) VALUES
  ('tpl-lobby', 'Lobby & area resepsionis', 'mini_plaza', 1, unixepoch()),
  ('tpl-toilet', 'Toilet pengunjung', 'mini_plaza', 1, unixepoch()),
  ('tpl-foodcourt', 'Area food court', 'mini_plaza', 1, unixepoch()),
  ('tpl-koridor', 'Koridor & lift', 'mini_plaza', 1, unixepoch()),
  ('tpl-ruang-keluarga', 'Ruang keluarga', 'rumah_dinas', 1, unixepoch()),
  ('tpl-kamar', 'Kamar tidur', 'rumah_dinas', 1, unixepoch()),
  ('tpl-kamar-mandi', 'Kamar mandi', 'rumah_dinas', 1, unixepoch());
