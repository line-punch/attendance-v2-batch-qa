'use strict';
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {measured}=require('../tests/helpers/measured-code.cjs'),{withMaintenance,writer}=require('../tests/helpers/maintenance-code.cjs');
const root=path.join(__dirname,'..');
const scenario=writer+`
 correction(A,savedA.date,[{requestId:savedA.requestId,type:'下班',time:'10:00:00',void:false}],[]);
 var correctedBefore=smokeBook.getSheetByName('打卡紀錄').getLastRow();requireOk('corrected-original-lookup',request(A,'LOOKUP',{requestId:savedA.requestId}));
 var correctedRows=smokeBook.getSheetByName('打卡紀錄').getDataRange().getValues();check('correction-retained',correctedRows.length===correctedBefore&&correctedRows.filter(function(r){return r[3]===A&&r[5]==='下班';}).length===1&&correctedRows.some(function(r){return r[3]===A&&r[5]==='下班'&&(r[2] instanceof Date?Utilities.formatDate(r[2],'Asia/Taipei','HH:mm:ss'):r[2])==='10:00:00';}));
 correction(A,savedA.date,[{requestId:savedA.requestId,type:'下班',time:'10:00:00',void:true}],[]);
 var voidBefore=smokeBook.getSheetByName('打卡紀錄').getLastRow();requireOk('void-original-lookup',request(A,'LOOKUP',{requestId:savedA.requestId}));check('void-retained',smokeBook.getSheetByName('打卡紀錄').getLastRow()===voidBefore&&!smokeBook.getSheetByName('打卡紀錄').getDataRange().getValues().some(function(r){return r[3]===A&&r[5]==='下班';}));
 var today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);correction(B,today,[],[{type:'上班',time:'08:30'}]);advanceSmokeTime(60000);
 var manualClaim=requireOk('manual-in-claim',request(B,'CLAIM',proof(4)));check('manual-in-out-enabled',manualClaim.profile.allowed.indexOf('下班')>=0);
 var manualSaved=requireOk('manual-in-nfc-out',punch(B,'下班',manualClaim.grantId));check('manual-out-projection-current',manualSaved.exportProjection==='CURRENT');
 check('no-fake-normal-in',!smokeBook.getSheetByName('V2_正常打卡').getDataRange().getValues().slice(1).some(function(r){var v=JSON.parse(r[1]);return v.employeeId===B&&v.date===today&&v.type==='上班';}));
 var legacy=smokeBook.getSheetByName('打卡紀錄');legacy.deleteColumn(12);var elevenBefore=legacy.getDataRange().getValues();
 requireOk('eleven-column-first',request(B,'LOOKUP',{requestId:savedB.requestId}));requireOk('eleven-column-retry',request(B,'LOOKUP',{requestId:savedB.requestId}));var elevenAfter=legacy.getDataRange().getValues();check('eleven-column-upgraded',legacy.getLastColumn()===12&&elevenAfter[0][11]==='出勤段次');check('eleven-columns-preserved',JSON.stringify(elevenBefore)===JSON.stringify(elevenAfter.map(function(r){return r.slice(0,11);})));
 `;
function regression(){
 const source=fs.readFileSync(path.join(root,'integration/NfcFormalCloudSmoke.gs'),'utf8');
 return measured(withMaintenance(source),0,scenario).slice(source.indexOf('function nfcFormalCandidateSmokeOwner(){')).replace('normal.length===6&&finalView.length===6','normal.length===7&&finalView.length===6');
}
function cloud(){
 let code=regression().replace('function nfcFormalCandidateSmokeOwner(){','function nfcRegressionMaintenanceOwner(){').replaceAll('NFC_FORMAL_SMOKE_RESULT','NFC_REGRESSION_MAINTENANCE2_20261218_RESULT').replaceAll('NFC_FORMAL_SMOKE_CLOCK_BOOK','NFC_REGRESSION_MAINTENANCE2_20261218_CLOCK_BOOK').replaceAll('NFC_FORMAL_SMOKE_CREDENTIAL_BOOK','NFC_REGRESSION_MAINTENANCE2_20261218_CREDENTIAL_BOOK').replace('var smokeEpoch=Date.now();',"var smokeEpoch=Date.parse('2026-12-18T01:30:00Z');");
 const reuse=`
var nativeSheets=SpreadsheetApp,prior=JSON.parse(outerSmokeProperties.getProperty('NFC_SPEED_CANDIDATE2_20261218_RESULT')||'null');
if(!prior||!Array.isArray(prior.createdTestFiles)||prior.createdTestFiles.length!==2)throw Error('TEST_PAIR_UNCONFIRMED');
var specs={},used={};prior.createdTestFiles.forEach(function(spec){var canonical=spec.name==='NFC速度隔離測試_候選2_出勤_20261218'?'LINE打卡系統':spec.name==='NFC速度隔離測試_候選2_合成憑證_20261218'?'YC_NFC_PRIVATE_CREDENTIALS_V1':null;if(!canonical||specs[canonical])throw Error('TEST_PAIR_NAME_MISMATCH');specs[canonical]=spec;});
function testBook(id){var kind=Object.keys(specs).find(function(k){return specs[k].id===id;});if(!kind)throw Error('NON_TEST_BOOK_FORBIDDEN');var spec=specs[kind],book=nativeSheets.openById(id);if(book.getId()!==spec.id||book.getName()!==spec.name)throw Error('TEST_BOOK_MISMATCH');return {getId:function(){return id;},getName:function(){return kind;},getSheets:function(){return book.getSheets();},getSheetByName:function(name){return book.getSheetByName(name);},insertSheet:function(name){return book.insertSheet(name);}};}
var startedKey='NFC_REGRESSION_MAINTENANCE2_20261218_STARTED';if(outerSmokeProperties.getProperty(startedKey))throw Error('REGRESSION_ALREADY_STARTED');outerSmokeProperties.setProperty(startedKey,new NativeDate().toISOString());
var Metrics={begin:function(){},end:function(){}};
`;
 const isolated=`var SpreadsheetApp={create:function(name){var spec=specs[name];if(!spec||used[name])throw Error('TEST_RESET_INVALID');used[name]=true;var book=testBook(spec.id);book.getSheets().forEach(function(sheet){sheet.getDataRange().clearContent();});return book;},openById:testBook,flush:function(){return nativeSheets.flush();}};`;
 code=code.replace('var result=(function(Date){',reuse+'\nvar result=(function(Date){\n'+isolated);
 new vm.Script(code);return code;
}
module.exports={regression,cloud};
if(require.main===module){const out=path.join(__dirname,'NfcRegressionCloudAudit.gs');fs.writeFileSync(out,cloud());console.log(JSON.stringify({output:out,realCredentialContents:false,reusesTaskCreatedPair:true,productionDeploymentNeeded:false}));}
