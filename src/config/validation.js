// Explicitly authorized configuration data only. Never accept JS source from API.
const finite=(n,min,max)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
const str=(s,n=150)=>typeof s==='string'&&s.trim()&&s.length<=n;
const obj=x=>x&&typeof x==='object'&&!Array.isArray(x);
const fail=msg=>{throw Error(msg)};
const assert=(x,m)=>{if(!x)fail(m)};
const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export function validatedConfig(name,value){
 if(name==='rates'){
  assert(obj(value)&&Object.keys(value).length<=100,'Cấu hình rates phải là object gồm tối đa 100 gói.');
  const out=Object.create(null);
  for(const [k,p] of Object.entries(value)){
   assert(/^[a-zA-Z0-9_.-]{1,40}$/.test(k)&&!['__proto__','constructor','prototype','demo'].includes(k),'Mã gói không hợp lệ');
   assert(obj(p)&&str(p.label)&&finite(p.rate,0,20)&&Number.isSafeInteger(p.fee)&&finite(p.fee,0,1000000)&&Array.isArray(p.entries)&&p.entries.length>0&&p.entries.length<=120,'Thông tin gói '+k+' không hợp lệ');
   assert((p.validFrom==null||day(p.validFrom))&&(p.validTo==null||day(p.validTo))&&(p.validFrom==null||p.validTo==null||p.validFrom<=p.validTo),'Thời gian áp dụng gói không hợp lệ');
   const entries=p.entries.map(e=>{assert(obj(e)&&Number.isInteger(e.tenor)&&finite(e.tenor,1,120)&&(e.coef==null||finite(e.coef,0.00001,1)),'Kỳ hạn/hệ số không hợp lệ');const r={tenor:e.tenor,...(e.coef!=null?{coef:e.coef}:{})};for(const prop of ['minPercent','maxPercent','minLoan','maxLoan'])if(e[prop]!=null){assert(finite(e[prop],0,prop.includes('Percent')?100:1e9)&&(!prop.includes('Loan')||Number.isSafeInteger(e[prop])),'Giới hạn gói không hợp lệ');r[prop]=e[prop]}assert((r.minPercent??0)<=(r.maxPercent??100)&&(r.minLoan??0)<=(r.maxLoan??1e9),'Khoảng giá trị ngược');return r});      const insuranceAllowed=p.insuranceAllowed===undefined?entries.some(e=>e.coef!=null):p.insuranceAllowed;assert(typeof insuranceAllowed==='boolean'&&(!insuranceAllowed||entries.some(e=>e.coef!=null)),'Gói bắt buộc có bảo hiểm cần ít nhất một kỳ hạn có hệ số bảo hiểm');out[k]={label:p.label,rate:p.rate,fee:p.fee,insuranceAllowed,...(p.validFrom!=null?{validFrom:p.validFrom}:{}),...(p.validTo!=null?{validTo:p.validTo}:{}),entries};
  }
  return out;
 }
 assert(Array.isArray(value)&&value.length<=2000,'Cấu hình phải là mảng tối đa 2000 bản ghi');
 if(name==='links')return value.map(x=>{assert(obj(x)&&str(x.title)&&str(x.url,1500),'Liên kết không hợp lệ');const u=new URL(x.url);assert(u.protocol==='https:'&&!u.username&&!u.password,'Chỉ chấp nhận URL HTTPS không có thông tin đăng nhập');assert(![...u.searchParams.keys()].some(k=>/token|secret|password|api.?key/i.test(k)),'Không đưa khóa hoặc token vào liên kết');return {title:x.title,url:x.url,description:typeof x.description==='string'?x.description.slice(0,300):''}});
 if(name==='schedule')return value.map(x=>{assert(obj(x)&&typeof x.username==='string'&&/^[a-z0-9_.-]{3,40}$/.test(x.username)&&typeof x.day==='string'&&day(x.day)&&str(x.location,150)&&str(x.shift,80),'Lịch không hợp lệ; cần username, day YYYY-MM-DD, location, shift');return {username:x.username,day:x.day,location:x.location,shift:x.shift}});
 if(name==='documents'){
  const cond=a=>{assert(Array.isArray(a)&&a.length>0&&a.length<=100,'Điều kiện chứng từ không hợp lệ');return a.map(c=>{assert(obj(c)&&Array.isArray(c.documents)&&c.documents.length<=25&&c.documents.every(d=>str(d,80)),'Danh sách chứng từ không hợp lệ');let o={documents:c.documents};for(const k of ['minDP','maxDP','maxDPExclusive'])if(c[k]!=null){assert(finite(c[k],0,100),'DP không hợp lệ');o[k]=c[k]}assert((o.minDP??0)<=(o.maxDP??100)&&(o.maxDPExclusive==null||(o.minDP??0)<o.maxDPExclusive),'Khoảng DP không hợp lệ');return o})};
  return value.map(r=>{assert(obj(r)&&Number.isSafeInteger(r.minFA)&&finite(r.minFA,0,1e9)&&(r.maxFA==null||Number.isSafeInteger(r.maxFA)&&finite(r.maxFA,r.minFA,1e9)),'Giới hạn khoản vay không hợp lệ');const o={minFA:r.minFA,maxFA:r.maxFA??null};if(r.conditions)o.conditions=cond(r.conditions);else{assert(obj(r.vehicleRules),'Thiếu vehicleRules');o.vehicleRules={normal:cond(r.vehicleRules.normal),low_risk:cond(r.vehicleRules.low_risk)}}return o})
 }
 fail('Loại cấu hình không hợp lệ')
}
