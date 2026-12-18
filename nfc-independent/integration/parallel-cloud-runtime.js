// Owner-only isolation audit. Unpublished HEAD /dev only; no public deployment.
function nfcParallelOwner_(){var e=Session.getActiveUser().getEmail();if(!e||e!==Session.getEffectiveUser().getEmail())throw Error('OWNER_REQUIRED');return e;}
function nfcParallelInitOwner(){
 nfcParallelOwner_();var p=PropertiesService.getScriptProperties(),key='NFC_PARALLEL_20261218_INIT';if(p.getProperty(key))return {ready:true,previous:true};
 var r=nfcRegressionParallelContext_({mode:'INIT',epoch:Date.parse('2026-12-20T01:30:00Z')});p.setProperty(key,JSON.stringify(r));return r;
}
function nfcParallelPrepareOwner(caseNumber){
 nfcParallelOwner_();if(!Number.isInteger(caseNumber)||caseNumber<1||caseNumber>4)throw Error('CASE_INVALID');var p=PropertiesService.getScriptProperties();if(!p.getProperty('NFC_PARALLEL_20261218_INIT'))throw Error('NOT_INITIALIZED');
 var key='NFC_PARALLEL_20261218_CASE_'+caseNumber,prior=p.getProperty(key);if(prior)return {planId:JSON.parse(prior).id,caseNumber:caseNumber};
 var epoch=Date.parse('2026-12-20T01:30:00Z')+(caseNumber-1)*86400000,prepared=nfcRegressionParallelContext_({mode:'PREPARE',caseNumber:caseNumber,epoch:epoch});
 var plan={id:Utilities.getUuid().replace(/-/g,''),caseNumber:caseNumber,epoch:epoch,date:prepared.date,requests:prepared.requests};p.setProperty('NFC_PARALLEL_20261218_PLAN_'+plan.id,JSON.stringify(plan));p.setProperty(key,JSON.stringify({id:plan.id}));return {planId:plan.id,caseNumber:caseNumber};
}
function nfcParallelPlan_(id){if(!/^[a-f0-9]{32}$/.test(id||''))throw Error('PLAN_INVALID');var raw=PropertiesService.getScriptProperties().getProperty('NFC_PARALLEL_20261218_PLAN_'+id);if(!raw)throw Error('PLAN_NOT_FOUND');return JSON.parse(raw);}
function nfcParallelSubmitOwner(id,index){
 nfcParallelOwner_();if(index!==0&&index!==1)throw Error('INDEX_INVALID');var plan=nfcParallelPlan_(id),started=Date.now(),reply=nfcRegressionParallelContext_({mode:'SUBMIT',epoch:plan.epoch,request:plan.requests[index]}),result={started:started,ended:Date.now(),reply:reply};
 PropertiesService.getScriptProperties().setProperty('NFC_PARALLEL_20261218_REPLY_'+id+'_'+index,JSON.stringify(result));return {completed:true};
}
function nfcParallelVerifyOwner(id){
 nfcParallelOwner_();var plan=nfcParallelPlan_(id),p=PropertiesService.getScriptProperties(),results=[0,1].map(function(i){var raw=p.getProperty('NFC_PARALLEL_20261218_REPLY_'+id+'_'+i);if(!raw)throw Error('REPLY_NOT_READY');return JSON.parse(raw);});
 var verified=nfcRegressionParallelContext_({mode:'VERIFY',epoch:plan.epoch,date:plan.date,caseNumber:plan.caseNumber,results:results});
 verified.caseNumber=plan.caseNumber;verified.overlap=Math.max(results[0].started,results[1].started)<Math.min(results[0].ended,results[1].ended);verified.executions=results;verified.productionWrites=0;verified.realEmployeesUsed=false;
 if(!verified.overlap)throw Error('OVERLAP_NOT_OBSERVED');p.setProperty('NFC_PARALLEL_20261218_RESULT_'+plan.caseNumber,JSON.stringify(verified));return verified;
}
function nfcParallelOwnerPage_(){
 nfcParallelOwner_();return HtmlService.createHtmlOutput(`<!doctype html><meta charset="utf-8"><title>NFC 雲端並行測試</title><style>body{font:20px system-ui;padding:24px;max-width:900px;margin:auto}button{font:inherit;padding:18px;background:#326654;color:white}pre{white-space:pre-wrap;font-size:16px}</style><h1>NFC 雲端並行測試</h1><p>只使用本次建立的合成測試資料，不建立正式出勤。</p><button id="start">執行四組並行測試</button><pre id="result">尚未開始</pre><script>
 const out=document.getElementById('result'),button=document.getElementById('start');
 const rpc=(name,...args)=>new Promise((resolve,reject)=>google.script.run.withSuccessHandler(resolve).withFailureHandler(e=>reject(Error(e.message)))[name](...args));
 button.onclick=async()=>{button.disabled=true;out.textContent='初始化合成測試手機……';try{await rpc('nfcParallelInitOwner');const all=[];for(let n=1;n<=4;n++){out.textContent+='\\n準備第 '+n+' 組';const plan=await rpc('nfcParallelPrepareOwner',n);await Promise.all([rpc('nfcParallelSubmitOwner',plan.planId,0),rpc('nfcParallelSubmitOwner',plan.planId,1)]);const result=await rpc('nfcParallelVerifyOwner',plan.planId);all.push(result);out.textContent+='\\n'+JSON.stringify(result);}out.textContent+='\\n四組全部通過';}catch(e){out.textContent+='\\n未通過：'+e.message;}};
 </script>`).addMetaTag('viewport','width=device-width,initial-scale=1');
}
