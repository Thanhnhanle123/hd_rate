
BEGIN;

-- ==========================================
-- RATE PRO v2.0
-- PostgreSQL / Render / Supabase
-- ==========================================

CREATE SCHEMA IF NOT EXISTS admin;

-- ==========================================
-- 01. PLANS - Gói thuê
-- ==========================================

CREATE TABLE IF NOT EXISTS admin.plans (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    price INTEGER NOT NULL CHECK (price >= 0),
    max_sessions INTEGER NOT NULL DEFAULT 2
        CHECK (max_sessions BETWEEN 1 AND 10),
    features TEXT[] NOT NULL DEFAULT ARRAY['finance'],
    active BOOLEAN NOT NULL DEFAULT TRUE
);

-- ==========================================
-- 02. USERS - Tài khoản người dùng
-- ==========================================

CREATE TABLE IF NOT EXISTS admin.users (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    username TEXT NOT NULL UNIQUE
        CHECK (username ~ '^[a-z0-9_.-]{3,40}$'),
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user'
        CHECK (role IN ('admin', 'user')),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    must_change BOOLEAN NOT NULL DEFAULT TRUE,
    plan_id BIGINT REFERENCES admin.plans(id),
    expires_at TIMESTAMPTZ,
    permissions TEXT[],
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_login TIMESTAMPTZ
);

-- ==========================================
-- 03. SESSIONS - Phiên đăng nhập
-- ==========================================

CREATE TABLE IF NOT EXISTS admin.sessions (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL
        REFERENCES admin.users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    device TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    last_seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS sessions_user_idx
ON admin.sessions(user_id, expires_at);

-- ==========================================
-- 04. PAYMENTS - Lịch sử thanh toán
-- ==========================================

CREATE TABLE IF NOT EXISTS admin.payments (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES admin.users(id),
    admin_id BIGINT NOT NULL REFERENCES admin.users(id),
    plan_id BIGINT NOT NULL REFERENCES admin.plans(id),
    plan_name TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount >= 0),
    months INTEGER NOT NULL CHECK (months BETWEEN 0 AND 24),
    days INTEGER NOT NULL CHECK (days BETWEEN 0 AND 365),
    previous_expiry TIMESTAMPTZ,
    new_expiry TIMESTAMPTZ NOT NULL,
    reference TEXT NOT NULL UNIQUE,
    note TEXT NOT NULL DEFAULT '',
    paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (months + days > 0)
);

-- ==========================================
-- 05. AUDIT - Nhật ký hoạt động
-- ==========================================

CREATE TABLE IF NOT EXISTS admin.audit (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id BIGINT REFERENCES admin.users(id),
    action TEXT NOT NULL,
    target TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==========================================
-- 06. LOGIN ATTEMPTS - Lịch sử đăng nhập
-- ==========================================

CREATE TABLE IF NOT EXISTS admin.login_attempts (
    username TEXT NOT NULL,
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS login_attempts_idx
ON admin.login_attempts(username, attempted_at);

-- ==========================================
-- 07. PRIVATE CONFIG - Cấu hình riêng tư
-- ==========================================

CREATE TABLE IF NOT EXISTS admin.private_config (
    key TEXT PRIMARY KEY
        CHECK (key IN (
            'rates',
            'documents',
            'schedule',
            'links'
        )),
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ==========================================
-- 08. ROW LEVEL SECURITY
-- ==========================================

ALTER TABLE admin.private_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE admin.login_attempts ENABLE ROW LEVEL SECURITY;

-- ==========================================
-- 09. SECURITY - PostgreSQL tiêu chuẩn
-- ==========================================

REVOKE ALL ON SCHEMA admin FROM PUBLIC;

REVOKE ALL ON ALL TABLES
IN SCHEMA admin FROM PUBLIC;

REVOKE ALL ON ALL SEQUENCES
IN SCHEMA admin FROM PUBLIC;

-- Bảo vệ các bảng được tạo trong tương lai
ALTER DEFAULT PRIVILEGES IN SCHEMA admin
REVOKE ALL ON TABLES FROM PUBLIC;

ALTER DEFAULT PRIVILEGES IN SCHEMA admin
REVOKE ALL ON SEQUENCES FROM PUBLIC;

-- ==========================================
-- 10. SECURITY - Tương thích Supabase
-- Chỉ thực hiện nếu role tồn tại
-- ==========================================

DO $$
DECLARE
    role_name TEXT;
BEGIN
    FOREACH role_name IN ARRAY ARRAY[
        'anon',
        'authenticated'
    ]
    LOOP
        IF EXISTS (
            SELECT 1
            FROM pg_roles
            WHERE rolname = role_name
        ) THEN

            EXECUTE format(
                'REVOKE ALL ON SCHEMA admin FROM %I',
                role_name
            );

            EXECUTE format(
                'REVOKE ALL ON ALL TABLES IN SCHEMA admin FROM %I',
                role_name
            );

            EXECUTE format(
                'REVOKE ALL ON ALL SEQUENCES IN SCHEMA admin FROM %I',
                role_name
            );

            EXECUTE format(
                'ALTER DEFAULT PRIVILEGES IN SCHEMA admin
                 REVOKE ALL ON TABLES FROM %I',
                role_name
            );

            EXECUTE format(
                'ALTER DEFAULT PRIVILEGES IN SCHEMA admin
                 REVOKE ALL ON SEQUENCES FROM %I',
                role_name
            );

            RAISE NOTICE 'Secured role: %', role_name;

        ELSE

            RAISE NOTICE 'Skipped missing role: %', role_name;

        END IF;
    END LOOP;
END;
$$;

-- ==========================================
-- 11. SEED DATA - Gói thuê mặc định
-- ==========================================

INSERT INTO admin.plans (
    name,
    price,
    max_sessions,
    features
)
VALUES
(
    'Standard',
    100000,
    2,
    ARRAY[
        'finance',
        'documents','crm','quotations','targets'
    ]
),
(
    'Pro',
    200000,
    2,
    ARRAY[
        'finance',
        'documents','crm','quotations','targets',
        'address',
        'schedule',
        'links'
    ]
)
ON CONFLICT (name) DO NOTHING;

-- ==========================================
-- 12. HOÀN TẤT
-- ==========================================

COMMIT;
