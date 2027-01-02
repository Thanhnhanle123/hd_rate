BEGIN;
CREATE TABLE IF NOT EXISTS plans(id INTEGER PRIMARY KEY,name TEXT UNIQUE NOT NULL,price INTEGER NOT NULL CHECK(price>=0),max_sessions INTEGER NOT NULL DEFAULT 2,features TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,username TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password_hash TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin','user')),active INTEGER NOT NULL DEFAULT 1,must_change INTEGER NOT NULL DEFAULT 1,plan_id INTEGER REFERENCES plans(id),expires_at TEXT,permissions TEXT,created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),last_login TEXT);
CREATE TABLE IF NOT EXISTS sessions(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,token_hash TEXT UNIQUE NOT NULL,device TEXT NOT NULL,created_at TEXT NOT NULL,expires_at TEXT NOT NULL,last_seen TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id,expires_at);
CREATE TABLE IF NOT EXISTS payments(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id),admin_id INTEGER NOT NULL REFERENCES users(id),plan_id INTEGER NOT NULL REFERENCES plans(id),plan_name TEXT NOT NULL,amount INTEGER NOT NULL CHECK(amount>=0),months INTEGER NOT NULL,days INTEGER NOT NULL,previous_expiry TEXT,new_expiry TEXT NOT NULL,reference TEXT NOT NULL UNIQUE,note TEXT NOT NULL,paid_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor_id INTEGER REFERENCES users(id),action TEXT NOT NULL,target TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS login_attempts(username TEXT NOT NULL,attempted_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS login_attempts_idx ON login_attempts(username,attempted_at);
CREATE TABLE IF NOT EXISTS private_config(key TEXT PRIMARY KEY,value TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS customers(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,name TEXT NOT NULL,phone TEXT NOT NULL DEFAULT '',pos TEXT NOT NULL DEFAULT '',product TEXT NOT NULL,status TEXT NOT NULL,loan BIGINT NOT NULL,contact_date TEXT NOT NULL,disbursed_date TEXT,contract_code TEXT NOT NULL DEFAULT '',followup_date TEXT,note TEXT NOT NULL DEFAULT '',bonus_group TEXT NOT NULL DEFAULT '',tenor INTEGER,insured INTEGER NOT NULL DEFAULT 0,holiday INTEGER NOT NULL DEFAULT 0,payment_day INTEGER,paid_periods INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS customer_owner_idx ON customers(user_id,contact_date);
CREATE TABLE IF NOT EXISTS targets(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,month TEXT NOT NULL,mc BIGINT NOT NULL,dl BIGINT NOT NULL,mc_pr3 REAL NOT NULL DEFAULT 95,mc_pr6 REAL NOT NULL DEFAULT 95,mc_pr3_na INTEGER NOT NULL DEFAULT 0,mc_pr6_na INTEGER NOT NULL DEFAULT 0,dl_pr3 REAL NOT NULL DEFAULT 95,dl_pr6 REAL NOT NULL DEFAULT 95,dl_pr3_na INTEGER NOT NULL DEFAULT 0,dl_pr6_na INTEGER NOT NULL DEFAULT 0,main_industry_percent REAL NOT NULL DEFAULT 100,total_percent REAL NOT NULL DEFAULT 100,PRIMARY KEY(user_id,month));
CREATE TABLE IF NOT EXISTS quotes(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,customer TEXT NOT NULL,vehicle TEXT NOT NULL,price BIGINT NOT NULL,down BIGINT NOT NULL,package_id TEXT NOT NULL,tenor INTEGER NOT NULL,insured INTEGER NOT NULL,monthly BIGINT NOT NULL,total BIGINT NOT NULL,created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS quote_terms (
  quote_id BIGINT NOT NULL REFERENCES quotes(id) ON DELETE CASCADE,
  tenor INTEGER NOT NULL CHECK(tenor BETWEEN 1 AND 120),
  monthly BIGINT NOT NULL CHECK(monthly>0),
  total BIGINT NOT NULL CHECK(total=monthly*tenor),
  PRIMARY KEY(quote_id,tenor)
);
CREATE TABLE IF NOT EXISTS preferences(user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,dark INTEGER NOT NULL DEFAULT 0,reminders INTEGER NOT NULL DEFAULT 1,reminder_days INTEGER NOT NULL DEFAULT 1,account_events INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS notification_reads(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,followup_date TEXT NOT NULL,PRIMARY KEY(user_id,customer_id,followup_date));
CREATE TABLE IF NOT EXISTS notification_events(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,kind TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,url TEXT NOT NULL DEFAULT '/#notifications',dedupe_key TEXT NOT NULL,created_at TEXT NOT NULL,read_at TEXT,UNIQUE(user_id,dedupe_key));
CREATE INDEX IF NOT EXISTS notification_events_user_idx ON notification_events(user_id,created_at);
CREATE TABLE IF NOT EXISTS push_subscriptions(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,endpoint TEXT NOT NULL UNIQUE,p256dh TEXT NOT NULL,auth TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id);
INSERT INTO plans(name,price,max_sessions,features) VALUES ('Standard',100000,2,'["finance","documents","crm","quotations","targets"]'),('Pro',200000,2,'["finance","documents","crm","quotations","targets","address","schedule","links"]') ON CONFLICT(name) DO NOTHING;
COMMIT;
