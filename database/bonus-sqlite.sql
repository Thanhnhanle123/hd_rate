BEGIN;
CREATE TABLE IF NOT EXISTS bonus_schemes (
 id INTEGER PRIMARY KEY AUTOINCREMENT, scheme_code TEXT NOT NULL CHECK(scheme_code IN ('MC','DL')), version INTEGER NOT NULL CHECK(version>0), name TEXT NOT NULL, effective_from TEXT NOT NULL, effective_to TEXT, active INTEGER NOT NULL DEFAULT 1, config TEXT NOT NULL, created_by INTEGER REFERENCES users(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(scheme_code,version), CHECK(effective_to IS NULL OR effective_to>=effective_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS bonus_one_active_scheme_idx ON bonus_schemes(scheme_code) WHERE active=1;
CREATE TABLE IF NOT EXISTS bonus_calculations (
 id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, period TEXT NOT NULL CHECK(period GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'), scheme_code TEXT NOT NULL CHECK(scheme_code IN ('MC','DL')), scheme_version INTEGER NOT NULL, inputs TEXT NOT NULL, result TEXT NOT NULL, total_amount NUMERIC NOT NULL CHECK(total_amount>=0), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY(scheme_code,scheme_version) REFERENCES bonus_schemes(scheme_code,version)
);
CREATE INDEX IF NOT EXISTS bonus_calculation_owner_idx ON bonus_calculations(user_id,period,scheme_code,created_at DESC);
COMMIT;
