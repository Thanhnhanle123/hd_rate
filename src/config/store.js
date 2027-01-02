// DB is the source of truth for rates, document rules and support links.
// Keep calculation API shapes compatible with finance.js. No JSON disk fallback.
import {tx,sqlite,lock} from '../infrastructure/database.js';
import {validatedConfig} from './validation.js';
export const configKeys=['rates','documents','links'];
export const isRelationalConfig=key=>configKeys.includes(key);
const pick=(row,props)=>{const out={};for(const [column,key] of props)if(row[column]!=null)out[key]=Number(row[column]);return out};
const precisionError=(msg,status=400)=>Object.assign(new Error(msg),{status});
const checkKey=key=>{if(!isRelationalConfig(key))throw precisionError('Loại cấu hình không hợp lệ',404)};
const stamp=()=>new Date().toISOString();
async function revision(c,key,mode='read'){
 checkKey(key);
 const result=await c.query('select revision,updated_at from admin.config_revisions where config_key=$1'+(mode==='write'?lock:sqlite?'':' FOR SHARE'),[key]);
 if(!result.rows[0])throw precisionError('Thiếu migration bảng cấu hình',503);
 return {revision:Number(result.rows[0].revision),updatedAt:result.rows[0].updated_at};
}
async function readValue(c,key){
 if(key==='rates'){
  const packages=(await c.query('select * from admin.rate_packages order by sort_order,code')).rows;
  const terms=(await c.query('select * from admin.rate_terms order by package_code,sort_order')).rows;
  const out=Object.create(null);for(const p of packages)out[p.code]={label:p.label,rate:Number(p.monthly_rate),fee:Number(p.monthly_fee),insuranceAllowed:!!p.insurance_allowed,...(p.valid_from!=null?{validFrom:String(p.valid_from).slice(0,10)}:{}),...(p.valid_to!=null?{validTo:String(p.valid_to).slice(0,10)}:{}),entries:[]};
  for(const t of terms){if(out[t.package_code])out[t.package_code].entries.push({tenor:Number(t.tenor),...pick(t,[['coefficient','coef'],['min_percent','minPercent'],['max_percent','maxPercent'],['min_loan','minLoan'],['max_loan','maxLoan']])})}
  return out;
 }
 if(key==='documents'){
  const rules=(await c.query('select * from admin.document_rules order by id')).rows;
  const conditions=(await c.query('select * from admin.document_conditions order by rule_id,vehicle_type,sort_order')).rows;
  const items=(await c.query('select * from admin.document_condition_items order by rule_id,vehicle_type,condition_order,sort_order')).rows;
  const map=new Map(), groups=new Map();
  for(const r of rules){
   const value={minFA:Number(r.min_loan),maxFA:r.max_loan!=null?Number(r.max_loan):null};
   if(r.rule_type==='all')value.conditions=[];else value.vehicleRules={low_risk:[],normal:[]};
   map.set(Number(r.id),value);
  }
  for(const c of conditions){
   const value={documents:[],...pick(c,[['min_dp','minDP'],['max_dp','maxDP'],['max_dp_exclusive','maxDPExclusive']])};
   const rule=map.get(Number(c.rule_id));
   if(c.vehicle_type==='all'&&rule?.conditions)rule.conditions.push(value);
   else if(rule?.vehicleRules?.[c.vehicle_type])rule.vehicleRules[c.vehicle_type].push(value);else throw Error('Dữ liệu loại quy tắc không nhất quán');
   groups.set(c.rule_id+'|'+c.vehicle_type+'|'+c.sort_order,value);
  }
  for(const item of items){groups.get(item.rule_id+'|'+item.vehicle_type+'|'+item.condition_order)?.documents.push(item.document_name)}
  return [...map.values()];
 }
 return (await c.query('select title,url,description from admin.support_links order by id')).rows;
}
export const getConfig=key=>tx(async c=>({...await revision(c,key),value:await readValue(c,key)}));
export async function replaceConfig(c,key,raw,expectedRevision){
 checkKey(key);
 let value;try{value=validatedConfig(key,raw)}catch(e){throw precisionError(e.message)}
 const prev=await revision(c,key,'write');
 if(expectedRevision!==undefined&&expectedRevision!==prev.revision)throw precisionError('Cấu hình đã được cập nhật bởi người khác. Tải lại dữ liệu trước khi lưu.',409);
 if(key==='rates'){
  await c.query('delete from admin.rate_packages'); // cascade terms
  let i=0;
  for(const [code,p] of Object.entries(value)){
   await c.query('insert into admin.rate_packages(code,label,monthly_rate,monthly_fee,insurance_allowed,valid_from,valid_to,sort_order) values($1,$2,$3,$4,$5,$6,$7,$8)',[code,p.label,p.rate,p.fee,p.insuranceAllowed,p.validFrom??null,p.validTo??null,i++]);
   for(const [j,t] of p.entries.entries())await c.query('insert into admin.rate_terms(package_code,sort_order,tenor,coefficient,min_percent,max_percent,min_loan,max_loan) values($1,$2,$3,$4,$5,$6,$7,$8)',[code,j,t.tenor,t.coef??null,t.minPercent??null,t.maxPercent??null,t.minLoan??null,t.maxLoan??null]);
  }
 }else if(key==='documents'){
  await c.query('delete from admin.document_rules'); // cascade conditions and items
  for(const [i,r] of value.entries()){
   await c.query('insert into admin.document_rules(id,min_loan,max_loan,rule_type) values($1,$2,$3,$4)',[i,r.minFA,r.maxFA,r.conditions?'all':'vehicle']);
   const groups=r.conditions?{all:r.conditions}:r.vehicleRules;
   for(const [type,conditions] of Object.entries(groups)){
    for(const [j,condition] of conditions.entries()){
     await c.query('insert into admin.document_conditions(rule_id,vehicle_type,sort_order,min_dp,max_dp,max_dp_exclusive) values($1,$2,$3,$4,$5,$6)',[i,type,j,condition.minDP??null,condition.maxDP??null,condition.maxDPExclusive??null]);
     for(const [k,doc] of condition.documents.entries())await c.query('insert into admin.document_condition_items(rule_id,vehicle_type,condition_order,sort_order,document_name) values($1,$2,$3,$4,$5)',[i,type,j,k,doc]);
    }
   }
  }
 }else{
  await c.query('delete from admin.support_links');
  for(const [i,l] of value.entries())await c.query('insert into admin.support_links(id,title,url,description) values($1,$2,$3,$4)',[i,l.title,l.url,l.description]);
 }
 const at=stamp(),next=prev.revision+1;
 await c.query('update admin.config_revisions set revision=$1,updated_at=$2 where config_key=$3',[next,at,key]);
 return {revision:next,updatedAt:at,count:Object.keys(value).length};
}
export async function migrateLegacyConfig(){
 // Only migrate rows from the old DB once; never reload JSON files or overwrite edits.
 const migrated=[];
 for(const key of configKeys)await tx(async c=>{
  const rev=await revision(c,key,'write');if(rev.revision!==0)return;
  const r=(await c.query('select value from admin.private_config where key=$1',[key])).rows[0];
  if(!r)return;
  await replaceConfig(c,key,r.value,0);
  migrated.push(key);
 });
 return migrated;
}
