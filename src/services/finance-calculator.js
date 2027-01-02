import fs from 'node:fs';
import { env } from '../config/env.js';
const demo=()=>({label:'MINH HỌA – không phải biểu lãi thực tế',rate:1,fee:12000,entries:[9,12,15,18,21,24,36].map(tenor=>({tenor}))});
const read=name=>JSON.parse(fs.readFileSync(new URL('../../private/'+name,import.meta.url),'utf8'));
export function privateData(name){if(!env.enablePrivateData)return null;try{return read(name)}catch(e){if(e.code==='ENOENT')return null;throw e}}
export function packages(){return env.enableDemoRates?{'demo':demo()}:{};}
export function ageMonths(dob,now=new Date()){
 if(!dob)return null;
 if(!/^\d{4}-\d{2}-\d{2}$/.test(dob))throw Error('Ngày sinh không hợp lệ');
 const d=new Date(dob+'T00:00:00Z');
 if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==dob)throw Error('Ngày sinh không hợp lệ');
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 const [y,m,day]=today.split('-').map(Number),[by,bm,bd]=dob.split('-').map(Number);
 const months=(y-by)*12+m-bm-(day<bd?1:0);
 if(months<0||months>150*12)throw Error('Ngày sinh không hợp lệ');
 return months;
}
export function packageAvailable(p,now=new Date()){
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Ho_Chi_Minh',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 return (!p.validFrom||String(p.validFrom).slice(0,10)<=today)&&(!p.validTo||String(p.validTo).slice(0,10)>=today);
}
export function packageRequiresInsurance(p){
 return p.insuranceAllowed === undefined
   ? p.entries.some(e => e.coef != null)
   : p.insuranceAllowed === true;
}
export function packageSupportsInsurance(p){
 return p.entries.some(e=>e.coef!=null);
}
export function calculate(input,config=packages(),now=new Date()){
 const {price,down,packageId,dob,insured=false}=input;
 if(!Number.isSafeInteger(price)||!Number.isSafeInteger(down)||price<=0||price>1e9||down<0||down>=price||typeof insured!=='boolean')throw Error('Giá xe hoặc trả trước không hợp lệ');
 if(typeof packageId!=='string'||!Object.hasOwn(config,packageId))throw Error('Gói lãi suất không khả dụng');
 const p=config[packageId];
 if(!packageAvailable(p,now))throw Error('Chương trình lãi suất chưa hoặc không còn hiệu lực');
 if(packageRequiresInsurance(p)&&!insured)throw Error('Gói lãi suất này bắt buộc có bảo hiểm khoản vay');
 if(insured&&!packageSupportsInsurance(p))throw Error('Gói lãi suất không hỗ trợ bảo hiểm khoản vay');
 const loan=price-down,dp=down/price*100,age=ageMonths(dob,now),rows=[];
 for(const e of p.entries){
  if(age!==null&&(age<216||age+e.tenor>840))continue;
  if((e.minPercent!=null&&dp+0.5<e.minPercent)||(e.maxPercent!=null&&dp-0.5>e.maxPercent)||(e.minLoan!=null&&loan<e.minLoan)||(e.maxLoan!=null&&loan>e.maxLoan))continue;
  if(insured&&e.coef==null)continue;
  const monthly=Math.ceil(((insured?loan*e.coef:loan*(1/e.tenor+p.rate/100))+p.fee)/1000)*1000;
  if(!Number.isSafeInteger(monthly)||monthly<=0)throw Error('Cấu hình hệ số không hợp lệ');
  rows.push({tenor:e.tenor,monthly,total:monthly*e.tenor,extra:monthly*e.tenor-loan});
 }
 return {price,down,loan,dp,age,rate:p.rate,label:p.label,demo:packageId==='demo',rows:rows.sort((a,b)=>a.tenor-b.tenor)};
}
export function installmentSuggestions(input,config=packages(),now=new Date()){
 const {price,down:currentDown}=input;
 if(!Number.isSafeInteger(price)||price<=0||price>1e9)throw Error('Giá xe không hợp lệ');
 const maxDown=Math.floor((price-1)/1000)*1000,
  suggestions=Array.from({length:17},(_,i)=>i*5).map(percent=>{
  const down=Math.min(Math.ceil(price*percent/10_000_000)*100_000,maxDown);
  const result=calculate({...input,down},config,now);
  return {percent,down,loan:result.loan,rows:result.rows};
 });
 if(currentDown!=null){
  if(!Number.isSafeInteger(currentDown)||currentDown<0||currentDown>=price)throw Error('Giá xe hoặc trả trước không hợp lệ');
  const percent=Number((currentDown/price*100).toFixed(6));
  if(!suggestions.some(item=>item.percent===percent&&item.down===currentDown)){
   const result=calculate({...input,down:currentDown},config,now);
   suggestions.push({percent,down:currentDown,loan:result.loan,rows:result.rows,current:true});
  }
 }
 return suggestions.sort((a,b)=>a.percent-b.percent);
}
export function documents(loan,dp,vehicleType,rules=null){
 if(!Number.isSafeInteger(loan)||loan<=0||!Number.isFinite(dp)||dp<0||dp>100||!['normal','low_risk'].includes(vehicleType))throw Error('Thông tin chứng từ không hợp lệ');
 if(!rules)return {available:false,message:'Chưa cấu hình quy định chứng từ được phép sử dụng.'};
 const rule=rules.find(r=>loan>=r.minFA&&(r.maxFA==null||loan<=r.maxFA));
 const conditions=rule?.vehicleRules?.[vehicleType]||rule?.conditions||[];
 const match=conditions.find(r=>dp>=(r.minDP??0)&&dp<=(r.maxDP??100)&&dp<(r.maxDPExclusive??Infinity));
 return {available:!!match,documents:match?.documents||[],message:match?'Tham khảo quy định đã nhập; xác minh trước khi tư vấn.':'Không tìm thấy điều kiện phù hợp.'};
}
