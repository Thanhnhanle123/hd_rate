// Local offline import only. Never run untrusted scripts. No network, no browser bundle.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
const args=process.argv.slice(2);
if(args.length!==2||args[1]!=='--i-have-permission'){console.error('npm run import:legacy -- /path/to/original-files --i-have-permission');process.exit(1)}
const dir=path.resolve(args[0]);const dest=new URL('../private/',import.meta.url);
function load(file,variable){const code=fs.readFileSync(path.join(dir,file),'utf8');return JSON.parse(JSON.stringify(vm.runInNewContext(code+'\n;'+variable,Object.create(null),{timeout:1000,contextCodeGeneration:{strings:false,wasm:false}})))}
const raw=load('he_so.js','HE_SO'),out={};
for(const [key,entries] of Object.entries(raw)){
 const rate=Number(key);if(!Number.isFinite(rate)||rate<0||rate>20)throw Error('Invalid package');
 const list=Array.isArray(entries)?entries:Object.entries(entries).map(([tenor,coef])=>({tenor:Number(tenor),coef}));
 const valid=list.map(e=>{
  if(!Number.isSafeInteger(e.tenor)||e.tenor<1||e.tenor>120||!Number.isFinite(e.coef)||e.coef<=0||e.coef>1)throw Error('Invalid coefficient');
  const row={tenor:e.tenor,coef:e.coef};
  for(const k of ['minPercent','maxPercent','minLoan','maxLoan'])if(e[k]!=null){if(!Number.isFinite(e[k])||e[k]<0)throw Error('Invalid range');row[k]=e[k]}
  return row;
 });
 out[key]={label:'Gói '+key+'%/tháng',rate,fee:12000,entries:valid};
}
const rules=load('documentRules.js','DOCUMENT_RULES');
function normalize(conditions){return conditions.map(c=>{const mapped={documents:c.documents};if(c.minDP!=null)mapped.minDP=c.minDP;if(c.maxDP!=null){if(Math.abs(c.maxDP%1-.99)<1e-6)mapped.maxDPExclusive=Math.ceil(c.maxDP);else mapped.maxDP=c.maxDP}return mapped})}
const docs=rules.map(r=>({minFA:r.minFA,maxFA:r.maxFA??null,...(r.conditions?{conditions:normalize(r.conditions)}:{vehicleRules:Object.fromEntries(Object.entries(r.vehicleRules).map(([k,v])=>[k,normalize(v)]))})}));
for(const [name,data] of [['rates.json',out],['documents.json',docs]])fs.writeFileSync(new URL(name,dest),JSON.stringify(data,null,2),{mode:0o600,flag:'wx'});
console.log('Nhập xong dữ liệu RIÊNG. Không commit, publish hoặc tải lên nếu chưa được phép. Khi được phép, dùng npm run config:push để nhập dữ liệu vào database.');
