'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {runNative}=require('./helpers/native-harness.cjs'),{build}=require('../integration/build-parallel-cloud.cjs');
test('parallel cloud audit scenarios enforce exact winners in a sequential local rehearsal, without claiming actual overlap',()=>{
 const original=fs.readFileSync(path.join(__dirname,'../integration/NfcFormalCloudSmoke.gs'),'utf8');
 const cloud=build({round:2});assert.match(cloud,/Utilities.sleep\(1000\)/);assert.match(cloud,/OVERLAP_NOT_OBSERVED/);assert.match(cloud,/NON_TEST_BOOK_FORBIDDEN/);assert.doesNotMatch(cloud,/speedNativeSheets\.create/);
 const entry=`function nfcParallelLocalTestOwner(){
 nfcFormalCandidateSmokeOwner();var p=PropertiesService.getScriptProperties(),clock=p.getProperty('NFC_FORMAL_SMOKE_CLOCK_BOOK'),cred=p.getProperty('NFC_FORMAL_SMOKE_CREDENTIAL_BOOK');
 var specs=[{id:clock,name:'NFC速度隔離測試_候選2_出勤_20261218'},{id:cred,name:'NFC速度隔離測試_候選2_合成憑證_20261218'}];specs.forEach(function(s){SpreadsheetApp.openById(s.id).setName(s.name);});p.setProperty('NFC_SPEED_CANDIDATE2_20261218_RESULT',JSON.stringify({createdTestFiles:specs}));
 nfcParallelInitOwner();var results=[];for(var n=1;n<=5;n++){var prep=nfcParallelPrepareOwner(n),plan=nfcParallelPlan_(prep.planId);nfcParallelSubmitOwner(prep.planId,0);nfcParallelSubmitOwner(prep.planId,1);var replies=[0,1].map(function(i){return JSON.parse(p.getProperty('NFC_PARALLEL2_20261218_REPLY_'+prep.planId+'_'+i));});results.push(nfcRegressionParallelContext_({mode:'VERIFY',epoch:plan.epoch,date:plan.date,caseNumber:n,results:replies}));}p.setProperty('NFC_FORMAL_SMOKE_RESULT',JSON.stringify({productionWrites:0,results:results}));}
 `;
 const {receipt}=runNative(original+'\n'+cloud.replace('Utilities.sleep(1000);','/* local rehearsal has no actual server delay */')+'\n'+entry,{entry:'nfcParallelLocalTestOwner'});
 assert.equal(receipt.results.length,5);assert.ok(receipt.results.every(r=>r.passed));assert.deepEqual(receipt.results.map(r=>r.normalRows),[2,1,1,1,2]);
});
