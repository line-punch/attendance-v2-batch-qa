'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {cloud}=require('./build-regression-cloud.cjs');
function build({round=4}={}){
 if(![1,2,3,4].includes(round))throw Error("ROUND_INVALID");
 const template=cloud();
 const start=template.indexOf('var result=(function(Date){');
 const tail=template.indexOf('function runNfcFormalCloudSmoke_(){');
 if(start<0||tail<0)throw Error('CONTEXT_CONTRACT');
 let context=template.slice(0,start).replace('function nfcRegressionMaintenanceOwner(){','function nfcRegressionParallelContext_(input){');
 context=context.replace(/,previous=outerSmokeProperties\.getProperty\('[^']+'\);if\(previous\)\{console\.log\(previous\);return;\}/,";");
 context=context.replace("Date.parse('2026-12-18T01:30:00Z')","input.epoch");
 context=context.replace(/var startedKey=[^\n]+\n/,'');
 let body=template.slice(start,tail);
 body=body.replace(/create:function\(name\)\{[^\n]+?\},openById:testBook/,"create:function(){throw Error('PARALLEL_CREATE_FORBIDDEN');},openById:testBook");
 const lockStart=body.indexOf('function staffLock_('),lockEnd=body.indexOf('\nfunction ',lockStart+1);
 let lock=body.slice(lockStart,lockEnd).replaceAll('Date.now()','NativeDate.now()');
 lock=lock.replace('try{return fn();}',"trace.push({at:'acquired',ms:NativeDate.now()});try{if(input.mode==='SUBMIT'&&!delayed){delayed=true;Utilities.sleep(1000);}return fn();}").replace('l.releaseLock();',"trace.push({at:'released',ms:NativeDate.now()});l.releaseLock();");
 body=body.slice(0,lockStart)+lock+body.slice(lockEnd);
 const harness=fs.readFileSync(path.join(__dirname,'cloud-smoke-harness.js'),'utf8');
 const settings=harness.match(/smokeValues=\{STAFF_ENABLED:[^\n]+/)[0];
 let helpers=harness.slice(harness.indexOf('  var phones={},serial=0;'),harness.indexOf('  enroll(A,1);'));
 helpers=helpers.replace("'V2_NFC_'+String(++serial).padStart(32,'0')","'V2_NFC_'+Utilities.getUuid().replace(/-/g,'')");
 helpers=helpers.replace("requireOk('native-gps-'+type,result);staffProjectSavedClock_(cfg,book,result.request.requestId);return result;", "if(result.ok)staffProjectSavedClock_(cfg,book,result.request.requestId);return result;");
 const run=`
 var trace=[],delayed=false,checks=[],A='NFC_FIXTURE_A',B='NFC_FIXTURE_B',subA='U'+'1'.repeat(32),subB='U'+'2'.repeat(32);
 function check(label,condition){if(!condition)throw Error('PARALLEL_CHECK:'+label);checks.push(label);}
 smokeBook=testBook(specs['LINE打卡系統'].id);smokeCfg={source:smokeBook.getId(),target:smokeBook.getId()};
 ${settings}
 smokeValues.STAFF_NFC_CREDENTIAL_BOOK=specs.YC_NFC_PRIVATE_CREDENTIALS_V1.id;
 if(smokeBook.getSheetByName('V2_出勤更正流水')){smokeValues.STAFF_MAINTENANCE_ENABLED='enabled';smokeValues.STAFF_MAINTENANCE_HAS_RECORDS='yes';}
 ${helpers}
 phones[A]={id:'PARALLEL_DEVICE_'+ '8'.repeat(24),key:'d3'.repeat(32)};phones[B]={id:'PARALLEL_DEVICE_'+'9'.repeat(24),key:'e4'.repeat(32)};
 if(input.mode==='INIT'){
  [A,B].forEach(function(id,i){var code=requireOk('parallel-issue-'+i,nfcOwnerIssueCode(id,String(i+8).repeat(32))).code;requireOk('parallel-enroll-'+i,request(id,'ENROLL',{code:code,keyHex:phones[id].key}));});
  return {ready:true,realEmployeesUsed:false};
 }
 if(input.mode==='PREPARE'){
  var n=input.caseNumber,counter=10+n*2,g1=claim(A,counter),g2=n===1?claim(B,counter+1):g1;
  function envelope(who,grant){return {kind:'NFC',employeeId:who,grantId:grant,requestId:'V2_NFC_'+Utilities.getUuid().replace(/-/g,'')};}
  var first=envelope(A,g1),second=n===1?envelope(B,g2):envelope(A,g1);
  if(n===2)second=Object.assign({},first);if(n===4||n===5)second={kind:'GPS',employeeId:n===5?B:A,requestId:'V2_GPS_'+Utilities.getUuid().replace(/-/g,'')};
  return {requests:[first,second],date:new Date(Date.now()+8*3600000).toISOString().slice(0,10)};
 }
 if(input.mode==='SUBMIT'){
  var r=input.request,reply=r.kind==='GPS'?gps(r.employeeId,'上班',r.requestId):punch(r.employeeId,'上班',r.grantId,r.requestId);
  return {ok:!!reply.ok,code:reply.code||'',duplicate:!!reply.duplicate,projection:reply.result&&reply.result.exportProjection||'',trace:trace};
 }
 if(input.mode==='VERIFY'){
  var date=input.date,normal=smokeBook.getSheetByName('V2_正常打卡').getDataRange().getValues().slice(1).map(function(r){return JSON.parse(r[1]);}).filter(function(r){return r.date===date;});
  var view=smokeBook.getSheetByName('打卡紀錄').getDataRange().getValues().slice(1).filter(function(r){return (r[1] instanceof Date?Utilities.formatDate(r[1],'Asia/Taipei','yyyy-MM-dd'):String(r[1]).replaceAll('/','-'))===date;});
  var expected=[1,5].indexOf(input.caseNumber)>=0?2:1,results=input.results,ok=results.filter(function(r){return r.reply.ok;});
  check('normal-count',normal.length===expected);check('view-count',view.length===expected);check('unique-original',new Set(normal.map(function(r){return r.requestId;})).size===normal.length);
  check('correct-employees',normal.every(function(r){return r.type==='上班'&&[A,B].indexOf(r.employeeId)>=0;})&&new Set(normal.map(function(r){return r.employeeId;})).size===expected);
  if(input.caseNumber===1)check('both-saved',ok.length===2&&!results.some(function(r){return r.reply.duplicate;}));
  if(input.caseNumber===2)check('same-id-idempotent',ok.length===2&&results.filter(function(r){return r.reply.duplicate;}).length===1);
  if(input.caseNumber===3)check('one-grant-once',ok.length===1&&results.some(function(r){return r.reply.code==='SCAN_REQUIRED';}));
  if(input.caseNumber===4)check('gps-nfc-single-winner',ok.length===1&&results.some(function(r){return ['CLOCK_ORDER_INVALID','CLOCK_ALREADY_STARTED','SAME_MINUTE'].indexOf(r.reply.code)>=0;}));
  if(input.caseNumber===5)check('mixed-employees-both-saved',ok.length===2&&new Set(normal.map(function(r){return r.source;})).size===2);
  return {passed:true,checks:checks,normalRows:normal.length,viewRows:view.length,sources:normal.map(function(r){return r.source;})};
 }
 throw Error('MODE_INVALID');
 `;
 context+=body+run+`\n})(SmokeDate);return result;\n}\n`;
 const runtime=fs.readFileSync(path.join(__dirname,'parallel-cloud-runtime.js'),'utf8');
 let out=context+'\n'+runtime;
 out=out.replace("catch (error) {if(!error.code)console.log('CLOUD_SMOKE_SERVICE '+String(error.message));","catch (error) {trace.push({error:String(error.message),code:error.code||''});if(!error.code)console.log('CLOUD_SMOKE_SERVICE '+String(error.message));");
 if(round>1){out=out.replaceAll('NFC_PARALLEL_20261218','NFC_PARALLEL'+round+'_20261218').replaceAll('PARALLEL_DEVICE_','PARALLEL'+round+'_DEVICE_').replaceAll('2026-12-20T01:30:00Z',round===2?'2026-12-24T01:30:00Z':round===3?'2026-12-28T01:30:00Z':'2027-01-01T01:30:00Z').replace('counter=10+n*2','counter='+String(10+(round-1)*20)+'+n*2').replace("String(i+8).repeat(32)",JSON.stringify(round===2?'b'.repeat(30):round===3?'c'.repeat(30):'d'.repeat(30))+"+String(i+1).padStart(2,'0')");}
 out=out.replace("catch(_){return {ok:false,code:'UNKNOWN',persisted:null};}","catch(error){trace.push({gpsError:String(error.message)});return {ok:false,code:'UNKNOWN',persisted:null};}");
 new vm.Script(out);return out;
}
module.exports={build};
if(require.main===module){const target=path.join(__dirname,'NfcParallelCloudAudit.gs');fs.writeFileSync(target,build());console.log(JSON.stringify({target,ownerOnly:true,newBooks:false,realClockWrites:false}));}
