import {migrate,pool,sqlite} from '../src/infrastructure/database.js';
import {migrateLegacyConfig} from '../src/config/store.js';
try{await migrate();const imported=await migrateLegacyConfig();if(imported.length)console.log('Chuyển dữ liệu DB v3.0:',imported.join(', '));console.log('Migration hoàn tất:',sqlite?'SQLite':'PostgreSQL')}catch(e){console.error('Migration lỗi:',e.message);process.exitCode=1}finally{await pool.end()}
