
import { buildNativeView, buildStripPayload, cacheSummary, meterSummary, quotaTotals, fmtMoney } from '../lib/native-ui.js';
function count(n){let s=0,d=0;const walk=(v,l)=>{if(!v||typeof v!=='object')return;if(Array.isArray(v)){for(const x of v)walk(x,l);return;}if(typeof v.type==='string'){s++;d=Math.max(d,l+1);l++;}for(const k in v){if(k!=='type')walk(v[k],l);}};walk(n,0);return{s,d};}
const now=Date.now();
const acct={id:'xzhaoran',ref:'COMMANDCODE_API_KEY_XZHAORAN',userName:'xzhaoran',keyName:'phone',enabled:true,failCount:0,cooling:false,configured:true,addedAt:now-86400000,
 usage:{ok:true,stale:false,fetchedAt:now-12000,plan:{name:'Go',status:'active',currentPeriodEnd:now+20*86400000},monthly:{remaining:6.4,total:10,used:3.6,percent:0.36,extra:1.5},fiveHour:{used:1.2,cap:3,remaining:1.8,percent:0.4,resetAt:now+7200000},weekly:{used:3.1,cap:6,remaining:2.9,percent:0.5167,resetAt:now+3*86400000},limited:false}};
const cache={last:{model:'deepseek/deepseek-v4.1-flash',at:now,inputTokens:12000,outputTokens:800,cacheReadTokens:5000,cacheWriteTokens:200,reasoningTokens:100,cacheHitRate:0.29,cacheReported:true},total:{requests:3,inputTokens:30000,outputTokens:1200,cacheReadTokens:15000,cacheWriteTokens:300,cacheReportedRequests:3},sessions:[{label:'abcd1234',requests:2,inputTokens:20000,cacheReadTokens:12000,cacheReportedRequests:2,outputTokens:700}]};
const snap={provider:'commandcode',credentialRef:'COMMANDCODE_API_KEY',credentialConfigured:true,credentialSource:'store',modelCount:70,login:{status:'idle'},activeAccounts:1,meter:{totalCalls:12,attributedCalls:6,consumed:0.6,perCall:0.1,samples:3,ready:true,updatedAt:now},cache,accounts:[acct]};
for(const [name,s] of Object.entries({one:snap,empty:{provider:'commandcode',modelCount:70,login:{status:'idle'},activeAccounts:0,accounts:[],meter:{totalCalls:0,ready:false,samples:0},cache:{total:{requests:0},sessions:[]}},waiting:{...snap,login:{status:'waiting',authUrl:'https://commandcode.ai/studio/auth/cli?callback=http%3A%2F%2Flocalhost%3A5959%2Fcallback&state=abc',callbackUrl:'http://localhost:5959/callback'}},error:{...snap,accounts:[{...acct,configured:false,usage:{ok:false,error:'401 unauthorized'}}]},many:{...snap,accounts:Array.from({length:12},(_,i)=>({...acct,id:'acct-'+i,ref:'REF_'+i}))}})){
  const v=buildNativeView(s,now,{text:'测试提示',tone:'info'});
  const json=JSON.stringify(v);
  console.log(name,'bytes',Buffer.byteLength(json),'nodes',count(v).s,'depth',count(v).d);
  if(Buffer.byteLength(json)>32768||count(v).s>120||count(v).d>8)throw new Error('budget exceeded '+name);
}
const totals=quotaTotals([acct]); console.log('totals',totals,'meter',meterSummary(totals,snap.meter));
console.log('cache lines',cacheSummary(cache));
const v=buildNativeView(snap,now,null); console.log('components',[...new Set(JSON.stringify(v).match(/"type":"[a-zA-Z]+"/g))].join(','));

console.log('--- strip payloads ---');
for(const [name,s] of Object.entries({one:snap,empty:{accounts:[],login:{status:'idle'}},waiting:{accounts:[],login:{status:'waiting'}},failed:{...snap,accounts:[{...acct,usage:{ok:false,error:'x'}}]},tight5:{...snap,meter:{ready:false},accounts:[{...acct,usage:{...acct.usage,monthly:{remaining:9.5,total:10,used:0.5,percent:0.05},fiveHour:{used:2.6,cap:3,remaining:0.4,percent:0.8667,resetAt:now+1000}}}]},multi:{...snap,meter:{ready:false},accounts:[acct,{...acct,id:'a2',ref:'R2',usage:{...acct.usage,monthly:{remaining:12.4,total:20,used:7.6,percent:0.38},fiveHour:{used:0.2,cap:3,remaining:2.8,percent:0.0667},weekly:{used:0.3,cap:6,remaining:5.7,percent:0.05}}}]}})){
  const p=buildStripPayload(s,now);const len=Array.from(p.text).length;console.log(name,JSON.stringify(p),'chars',len);if(len>24)throw new Error('strip too long '+name);if(!['good','warn','bad','info','muted'].includes(p.tone))throw new Error('bad tone');if(p.icon!=='coin')throw new Error('bad icon');
}
