import fs from 'node:fs';
import {tx,pool,migrate} from '../src/infrastructure/database.js';
import {getConfig,isRelationalConfig,replaceConfig,migrateLegacyConfig} from '../src/config/store.js';
import {validatedConfig} from '../src/config/validation.js';
const args=process.argv.slice(2);
const names=[...new Set(args.filter(x=>!['--i-have-permission','--replace'].includes(x)))];
try{
 if(!args.includes('--i-have-permission')||!names.length||names.some(n=>!['rates','documents','links','schedule'].includes(n)))throw Error('npm run config:push -- rates documents links --i-have-permission [--replace]');
 await migrate();await migrateLegacyConfig();
 const records=[];
 for(const name of names){const raw=JSON.parse(fs.readFileSync(new URL('../private/'+name+'.json',import.meta.url),'utf8'));const value=validatedConfig(name,raw);const revision=isRelationalConfig(name)?(await getConfig(name)).revision:null;records.push({name,value,revision})}
 await tx(async c=>{
  for(const {name,value,revision} of records){
   if(isRelationalConfig(name)){
    if(revision>0&&!args.includes('--replace'))throw Error('Dữ liệu '+name+' đã có trên DB. Không ghi đè; dùng Admin hoặc --replace khi chủ động thay thế.');
    await replaceConfig(c,name,value,revision);
   }else{
    const r=await c.query('select key from admin.private_config where key=$1',['schedule']);
    if(r.rowCount&&!args.includes('--replace'))throw Error('Schedule đã tồn tại; dùng --replace để thay thế.');
    await c.query('insert into admin.private_config(key,value,updated_at) values($1,$2,$3) on conflict(key) do update set value=excluded.value,updated_at=excluded.updated_at',[name,JSON.stringify(value),new Date().toISOString()]);
   }
  }
 });
 console.log('Đã nhập cấu hình vào DB:',names.join(', '));
}catch(e){console.error(e.message);process.exitCode=1}finally{await pool.end()}
