import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import pg from 'pg';
export const sqlite = !process.env.DATABASE_URL;
const prod=process.env.NODE_ENV==='production';
if(sqlite && prod && process.env.ALLOW_SQLITE_PRODUCTION!=='true') throw Error('Production cần DATABASE_URL PostgreSQL (hoặc cấu hình SQLite persistent có chủ đích).');
let db,pgPool;
if(sqlite){
 const file=path.resolve(process.env.SQLITE_PATH||'./data/HD-rate-pro.sqlite');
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
function normalize(row){const obj={...row};for(const [k,v] of Object.entries(obj)){if(v instanceof Date)obj[k]=v.toISOString();if(sqlite&&['active','must_change','current','subscribed'].includes(k))obj[k]=!!v;if(sqlite&&['features','value'].includes(k)&&typeof v==='string'){try{obj[k]=JSON.parse(v)}catch{}}}return obj;}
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
export async function migrate(){
 if(sqlite){db.exec(fs.readFileSync(new URL('../database/sqlite.sql',import.meta.url),'utf8'));db.exec(fs.readFileSync(new URL('../database/config.sql',import.meta.url),'utf8').replace(/\badmin\./g,''));return}
 const c=await pgPool.connect();try{await c.query('SELECT pg_advisory_lock(41002000)');await c.query(fs.readFileSync(new URL('../database/schema.sql',import.meta.url),'utf8'));await c.query(fs.readFileSync(new URL('../database/workspace.sql',import.meta.url),'utf8'));await c.query(fs.readFileSync(new URL('../database/config.sql',import.meta.url),'utf8'));await c.query(fs.readFileSync(new URL('../database/config-security.sql',import.meta.url),'utf8'))}catch(e){await c.query('ROLLBACK').catch(()=>{});throw e}finally{await c.query('SELECT pg_advisory_unlock(41002000)').catch(()=>{});c.release()}
}
export const pool={end:async()=>{if(sqlite)db.close();else await pgPool.end()}};
