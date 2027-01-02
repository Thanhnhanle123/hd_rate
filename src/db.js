import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
import { DEFAULT_BONUS_CONFIG } from './bonus-defaults.js';
export const sqlite = !process.env.DATABASE_URL;
const prod=process.env.NODE_ENV==='production';
if(sqlite && prod && process.env.ALLOW_SQLITE_PRODUCTION!=='true') throw Error('Production cần DATABASE_URL PostgreSQL (hoặc cấu hình SQLite persistent có chủ đích).');
let db,pgPool;
if(sqlite){
 const file=path.resolve(process.env.SQLITE_PATH||'./data/hd.sqlite');
 fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
 db=new DatabaseSync(file);fs.chmodSync(file,0o600);
 db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;');
}else{
 const url=new URL(process.env.DATABASE_URL);
 const ssl=!['localhost','127.0.0.1','::1','db'].includes(url.hostname)||process.env.DB_SSL==='true';
 for(const k of ['sslmode','sslcert','sslkey','sslrootcert'])url.searchParams.delete(k);
 pgPool=new pg.Pool({connectionString:url.href,ssl:ssl?{rejectUnauthorized:true,...(process.env.DATABASE_CA_BASE64?{ca:Buffer.from(process.env.DATABASE_CA_BASE64,'base64').toString()}: {})}:false,max:10,connectionTimeoutMillis:10000});
 pgPool.on('error',()=>console.error('Database connection interrupted'));
}
function normalize(row){const obj={...row};for(const [k,v] of Object.entries(obj)){if(v instanceof Date)obj[k]=v.toISOString();if(sqlite&&['active','must_change','current','subscribed','insured','holiday','mc_pr3_na','mc_pr6_na','dl_pr3_na','dl_pr6_na','account_events'].includes(k))obj[k]=!!v;if(sqlite&&['features','permissions','value'].includes(k)&&typeof v==='string'){try{obj[k]=JSON.parse(v)}catch{obj[k]=k==='permissions' ? null : []}}}return obj;}
function localQuery(sql,args=[]){
 const bind=[];let query=sql.replace(/\badmin\./g,'').replace(/\$([0-9]+)/g,(_,n)=>{let v=args[Number(n)-1];bind.push(typeof v==='boolean'?Number(v):v instanceof Date?v.toISOString():typeof v==='object'&&v!==null?JSON.stringify(v):v??null);return '?'});
 const st=db.prepare(query);let rows=[],rowCount=0;
 if(/^\s*(SELECT|WITH|PRAGMA)/i.test(query)||/\bRETURNING\b/i.test(query)){rows=st.all(...bind).map(normalize);rowCount=rows.length;}else rowCount=Number(st.run(...bind).changes);
 return {rows,rowCount};
}
async function pgQuery(client,sql,args){let r=await client.query(sql,args);return {...r,rows:r.rows.map(normalize)};}
let tail=Promise.resolve();
function serial(fn){const p=tail.then(fn);tail=p.catch(()=>{});return p;}
export const q=(sql,args=[])=>sqlite?serial(()=>localQuery(sql,args)):pgQuery(pgPool,sql,args);
export const lock=sqlite?'':' FOR UPDATE';
export async function tx(fn){
 if(sqlite)return serial(async()=>{db.exec('BEGIN IMMEDIATE');try{const r=await fn({query:async(sql,args)=>localQuery(sql,args)});db.exec('COMMIT');return r}catch(e){db.exec('ROLLBACK');throw e}});
 const c=await pgPool.connect();try{await c.query('BEGIN');const r=await fn({query:(sql,args=[])=>pgQuery(c,sql,args)});await c.query('COMMIT');return r}catch(e){await c.query('ROLLBACK');throw e}finally{c.release()}
}
async function migrateBase(){
 if(sqlite){db.exec(fs.readFileSync(new URL('../database/sqlite.sql',import.meta.url),'utf8'));db.exec(fs.readFileSync(new URL('../database/config.sql',import.meta.url),'utf8').replace(/\badmin\./g,''));db.exec(fs.readFileSync(new URL('../database/bonus-sqlite.sql',import.meta.url),'utf8'));const ensureColumn=(table,name,definition)=>{const cols=db.prepare(`PRAGMA table_info(${table})`).all().map(x=>x.name);if(!cols.includes(name))db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`)};ensureColumn('users','permissions','TEXT');ensureColumn('preferences','reminder_days','INTEGER NOT NULL DEFAULT 1');ensureColumn('preferences','account_events','INTEGER NOT NULL DEFAULT 1');for(const [name,def] of [['valid_from','DATE'],['valid_to','DATE']])ensureColumn('rate_packages',name,def); for(const [name,def] of [['bonus_group',"TEXT NOT NULL DEFAULT ''"],['tenor','INTEGER'],['insured','INTEGER NOT NULL DEFAULT 0'],['holiday','INTEGER NOT NULL DEFAULT 0'],['payment_day','INTEGER'],['paid_periods','INTEGER NOT NULL DEFAULT 0']])ensureColumn('customers',name,def);for(const [name,def] of [['mc_pr3','REAL NOT NULL DEFAULT 95'],['mc_pr6','REAL NOT NULL DEFAULT 95'],['mc_pr3_na','INTEGER NOT NULL DEFAULT 0'],['mc_pr6_na','INTEGER NOT NULL DEFAULT 0'],['dl_pr3','REAL NOT NULL DEFAULT 95'],['dl_pr6','REAL NOT NULL DEFAULT 95'],['dl_pr3_na','INTEGER NOT NULL DEFAULT 0'],['dl_pr6_na','INTEGER NOT NULL DEFAULT 0'],['main_industry_percent','REAL NOT NULL DEFAULT 100'],['total_percent','REAL NOT NULL DEFAULT 100']])ensureColumn('targets',name,def);for(const scheme of ['MC','DL']){const config=DEFAULT_BONUS_CONFIG[scheme];await q('INSERT OR IGNORE INTO bonus_schemes(scheme_code,version,name,effective_from,active,config) VALUES($1,1,$2,$3,1,$4)',[scheme,config.name,config.effectiveFrom,JSON.stringify(config)])}return}
 const c=await pgPool.connect();try{await c.query('SELECT pg_advisory_lock(41002000)');await c.query(fs.readFileSync(new URL('../database/schema.sql',import.meta.url),'utf8'));await c.query(fs.readFileSync(new URL('../database/workspace.sql',import.meta.url),'utf8'));await c.query(fs.readFileSync(new URL('../database/config.sql',import.meta.url),'utf8'));await c.query('ALTER TABLE admin.rate_packages ADD COLUMN IF NOT EXISTS valid_from DATE, ADD COLUMN IF NOT EXISTS valid_to DATE');await c.query(fs.readFileSync(new URL('../database/config-security.sql',import.meta.url),'utf8'));await c.query(fs.readFileSync(new URL('../database/bonus.sql',import.meta.url),'utf8'));for(const scheme of ['MC','DL']){const config=DEFAULT_BONUS_CONFIG[scheme];await c.query('INSERT INTO admin.bonus_schemes(scheme_code,version,name,effective_from,active,config) VALUES($1,1,$2,$3,true,$4::jsonb) ON CONFLICT(scheme_code,version) DO NOTHING',[scheme,config.name,config.effectiveFrom,JSON.stringify(config)])}}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{await c.query('SELECT pg_advisory_unlock(41002000)').catch(()=>{});c.release()}
}
export async function migrate(){
 await migrateBase();
 if(sqlite){
  const columns=db.prepare('PRAGMA table_info(rate_packages)').all().map(x=>x.name);
  if(!columns.includes('insurance_allowed')){
   db.exec('ALTER TABLE rate_packages ADD COLUMN insurance_allowed INTEGER NOT NULL DEFAULT 0');
   db.exec('UPDATE rate_packages SET insurance_allowed=1 WHERE EXISTS (SELECT 1 FROM rate_terms WHERE rate_terms.package_code=rate_packages.code AND rate_terms.coefficient IS NOT NULL)');
  }
  return;
 }
 await q(`DO $migration$
 BEGIN
  PERFORM pg_advisory_xact_lock(41002000);
  ALTER TABLE admin.users ADD COLUMN IF NOT EXISTS permissions TEXT[];
  ALTER TABLE admin.preferences ADD COLUMN IF NOT EXISTS reminder_days INTEGER NOT NULL DEFAULT 1 CHECK (reminder_days BETWEEN 0 AND 30);
  ALTER TABLE admin.preferences ADD COLUMN IF NOT EXISTS account_events BOOLEAN NOT NULL DEFAULT TRUE;
  ALTER TABLE admin.customers ADD COLUMN IF NOT EXISTS payment_day INTEGER CHECK (payment_day BETWEEN 1 AND 31);
  ALTER TABLE admin.customers ADD COLUMN IF NOT EXISTS paid_periods INTEGER NOT NULL DEFAULT 0 CHECK (paid_periods >= 0);
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='admin' AND table_name='rate_packages' AND column_name='insurance_allowed') THEN
   ALTER TABLE admin.rate_packages ADD COLUMN insurance_allowed BOOLEAN NOT NULL DEFAULT FALSE;
   UPDATE admin.rate_packages SET insurance_allowed=TRUE WHERE EXISTS (SELECT 1 FROM admin.rate_terms WHERE admin.rate_terms.package_code=admin.rate_packages.code AND admin.rate_terms.coefficient IS NOT NULL);
  END IF;
 END
 $migration$`);
}
export const pool={end:async()=>{if(sqlite)db.close();else await pgPool.end()}};
