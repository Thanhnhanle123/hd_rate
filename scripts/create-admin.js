import { pool, q } from '../src/infrastructure/database.js';
import { hashPassword, normalizeUsername, usernameValid } from '../src/lib/security.js';
import { env } from '../src/config/env.js';
try{const u=normalizeUsername(env.adminUsername);if(!usernameValid(u))throw Error('Username không hợp lệ');const h=await hashPassword(env.adminPassword);const r=await q("insert into admin.users(username,name,password_hash,role,must_change) values($1,'Quản trị viên',$2,'admin',true) on conflict(username) do nothing returning id",[u,h]);console.log(r.rowCount?'Đã tạo admin.':'Username đã tồn tại; không thay đổi tài khoản.')}catch(e){console.error(e.message);process.exitCode=1}finally{await pool.end()}
