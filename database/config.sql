-- Dữ liệu cấu hình quan hệ, độc lập với JSON dự phòng.
BEGIN;
CREATE TABLE IF NOT EXISTS admin.config_revisions (
  config_key VARCHAR(20) PRIMARY KEY CHECK (config_key IN ('rates','documents','links')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision>=0),
  updated_at TIMESTAMPTZ
);
INSERT INTO admin.config_revisions(config_key) VALUES ('rates'),('documents'),('links') ON CONFLICT(config_key) DO NOTHING;
CREATE TABLE IF NOT EXISTS admin.rate_packages (
  code VARCHAR(40) PRIMARY KEY,
  label VARCHAR(150) NOT NULL,
  monthly_rate NUMERIC NOT NULL CHECK(monthly_rate BETWEEN 0 AND 20),
  monthly_fee INTEGER NOT NULL CHECK(monthly_fee BETWEEN 0 AND 1000000),
  insurance_allowed BOOLEAN NOT NULL DEFAULT FALSE,
  valid_from DATE,
  valid_to DATE,
  sort_order INTEGER NOT NULL CHECK(sort_order>=0)
);
CREATE TABLE IF NOT EXISTS admin.rate_terms (
  package_code VARCHAR(40) NOT NULL REFERENCES admin.rate_packages(code) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL CHECK(sort_order>=0),
  tenor INTEGER NOT NULL CHECK(tenor BETWEEN 1 AND 120),
  coefficient NUMERIC CHECK(coefficient BETWEEN 0.00001 AND 1),
  min_percent NUMERIC CHECK(min_percent BETWEEN 0 AND 100),
  max_percent NUMERIC CHECK(max_percent BETWEEN 0 AND 100),
  min_loan BIGINT CHECK(min_loan BETWEEN 0 AND 1000000000),
  max_loan BIGINT CHECK(max_loan BETWEEN 0 AND 1000000000),
  CHECK(min_percent IS NULL OR max_percent IS NULL OR min_percent<=max_percent),
  CHECK(min_loan IS NULL OR max_loan IS NULL OR min_loan<=max_loan),
  PRIMARY KEY(package_code,sort_order)
);
CREATE TABLE IF NOT EXISTS admin.document_rules (
  id INTEGER PRIMARY KEY CHECK(id>=0),
  min_loan BIGINT NOT NULL CHECK(min_loan BETWEEN 0 AND 1000000000),
  max_loan BIGINT CHECK(max_loan BETWEEN min_loan AND 1000000000),
  rule_type VARCHAR(10) NOT NULL CHECK(rule_type IN ('all','vehicle'))
);
CREATE TABLE IF NOT EXISTS admin.document_conditions (
  rule_id INTEGER NOT NULL REFERENCES admin.document_rules(id) ON DELETE CASCADE,
  vehicle_type VARCHAR(10) NOT NULL CHECK(vehicle_type IN ('all','normal','low_risk')),
  sort_order INTEGER NOT NULL CHECK(sort_order>=0),
  min_dp NUMERIC CHECK(min_dp BETWEEN 0 AND 100),
  max_dp NUMERIC CHECK(max_dp BETWEEN 0 AND 100),
  max_dp_exclusive NUMERIC CHECK(max_dp_exclusive BETWEEN 0 AND 100),
  CHECK(min_dp IS NULL OR max_dp IS NULL OR min_dp<=max_dp),
  CHECK(min_dp IS NULL OR max_dp_exclusive IS NULL OR min_dp<max_dp_exclusive),
  PRIMARY KEY(rule_id,vehicle_type,sort_order)
);
CREATE TABLE IF NOT EXISTS admin.document_condition_items (
  rule_id INTEGER NOT NULL,
  vehicle_type VARCHAR(10) NOT NULL,
  condition_order INTEGER NOT NULL,
  sort_order INTEGER NOT NULL CHECK(sort_order>=0),
  document_name VARCHAR(80) NOT NULL,
  FOREIGN KEY(rule_id,vehicle_type,condition_order) REFERENCES admin.document_conditions(rule_id,vehicle_type,sort_order) ON DELETE CASCADE,
  PRIMARY KEY(rule_id,vehicle_type,condition_order,sort_order)
);
CREATE TABLE IF NOT EXISTS admin.support_links (
  id INTEGER PRIMARY KEY CHECK(id>=0),
  title VARCHAR(150) NOT NULL,
  url VARCHAR(1500) NOT NULL,
  description VARCHAR(300) NOT NULL DEFAULT ''
);
COMMIT;
