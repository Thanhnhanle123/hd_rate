BEGIN;
CREATE TABLE IF NOT EXISTS admin.bonus_schemes (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scheme_code VARCHAR(8) NOT NULL CHECK (scheme_code IN ('MC','DL')),
  version INTEGER NOT NULL CHECK (version > 0),
  name TEXT NOT NULL,
  effective_from DATE NOT NULL,
  effective_to DATE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  config JSONB NOT NULL,
  created_by BIGINT REFERENCES admin.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (scheme_code, version),
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE UNIQUE INDEX IF NOT EXISTS bonus_one_active_scheme_idx
  ON admin.bonus_schemes(scheme_code) WHERE active = TRUE;
CREATE TABLE IF NOT EXISTS admin.bonus_calculations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES admin.users(id) ON DELETE CASCADE,
  period VARCHAR(7) NOT NULL CHECK (period ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  scheme_code VARCHAR(8) NOT NULL CHECK (scheme_code IN ('MC','DL')),
  scheme_version INTEGER NOT NULL,
  inputs JSONB NOT NULL,
  result JSONB NOT NULL,
  total_amount NUMERIC(16,2) NOT NULL CHECK (total_amount >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (scheme_code, scheme_version) REFERENCES admin.bonus_schemes(scheme_code, version)
);
CREATE INDEX IF NOT EXISTS bonus_calculation_owner_idx
  ON admin.bonus_calculations(user_id, period, scheme_code, created_at DESC);
ALTER TABLE admin.bonus_schemes ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.bonus_calculations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON admin.bonus_schemes, admin.bonus_calculations FROM PUBLIC;
REVOKE ALL ON SEQUENCE admin.bonus_schemes_id_seq, admin.bonus_calculations_id_seq FROM PUBLIC;
COMMIT;
