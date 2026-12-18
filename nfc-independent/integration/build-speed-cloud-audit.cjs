'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const {measured}=require('../tests/helpers/measured-code.cjs');
function audit(source,label,entry,prefix){
 let text=source.slice(source.indexOf('function nfcFormalCandidateSmokeOwner(){'));
 if(!text.startsWith('function nfcFormalCandidateSmokeOwner(){'))throw Error('OWNER_FUNCTION_MISSING');
 text=measured(text,1200);
 text=text.replace('function nfcFormalCandidateSmokeOwner(){','function '+entry+'(){');
 text=text.replaceAll('NFC_FORMAL_SMOKE_RESULT',prefix+'_RESULT').replaceAll('NFC_FORMAL_SMOKE_CLOCK_BOOK',prefix+'_CLOCK_BOOK').replaceAll('NFC_FORMAL_SMOKE_CREDENTIAL_BOOK',prefix+'_CREDENTIAL_BOOK');
 text=text.replace('var smokeEpoch=Date.now();',"var smokeEpoch=Date.parse('2026-12-18T01:30:00Z');");
 text=text.replace('var token=Metrics.begin(operation);try{return nfcCall(r);}finally{Metrics.end(token);}', 'var token=Metrics.begin(operation),reply;try{reply=nfcCall(r);return reply;}finally{Metrics.end(token,reply);}');
 const before='var result=(function(Date){';
 const metrics=`var speedNativeSheets=SpreadsheetApp,speedAllowed={},speedBooks=[],speedSamples=[],speedStarted=NativeDate.now();
var Metrics={begin:function(operation){return {operation:operation,at:NativeDate.now()};},end:function(token,reply){speedSamples.push({operation:token.operation,ms:NativeDate.now()-token.at,ok:!!(reply&&reply.ok),code:reply&&reply.code||'',duplicate:!!(reply&&reply.duplicate),projection:reply&&reply.result&&reply.result.exportProjection||''});}};
var previousRun=outerSmokeProperties.getProperty('${prefix}_STARTED');if(previousRun)throw Error('AUDIT_ALREADY_STARTED_CHECK_EXISTING_BOOKS');outerSmokeProperties.setProperty('${prefix}_STARTED',new NativeDate().toISOString());
`;
 const isolated=`var SpreadsheetApp={create:function(name){var book=speedNativeSheets.create(name);speedAllowed[book.getId()]=true;speedBooks.push({book:book,name:name});return book;},openById:function(id){if(!speedAllowed[id])throw Error('SPEED_AUDIT_NON_TEST_BOOK_FORBIDDEN');return speedNativeSheets.openById(id);},flush:function(){return speedNativeSheets.flush();}};
`;
 text=text.replace(before,metrics+before+'\n'+isolated);
 text=text.replace(" requireOk('native-profile-open',request(A,'PROFILE',{}));", " for(var profileRound=0;profileRound<3;profileRound++)requireOk('native-profile-open-'+profileRound,request(A,'PROFILE',{}));");
 // Force a true Google Sheets Date cell to cover formatted-date TextFinder.
 const types=`
 var typedView=smokeBook.getSheetByName('打卡紀錄'),typedRows=typedView.getDataRange().getValues(),typedIndex=-1;
 for(var index=1;index<typedRows.length;index++)if(typedRows[index][3]===B&&typedRows[index][10]==='NFC')typedIndex=index+1;
 check('typed-target-found',typedIndex>1);typedView.getRange(typedIndex,2).setValue(new Date(savedB.date+'T00:00:00+08:00')).setNumberFormat('yyyy/MM/dd');SpreadsheetApp.flush();
 var typedReply=requireOk('typed-date-projection',request(B,'LOOKUP',{requestId:savedB.requestId}));check('typed-date-current',typedReply.exportProjection==='CURRENT');
 check('typed-date-no-duplicate',typedView.getLastRow()===1206);
 `;
 text=text.replace("  requireOk('native-revoke'",types+"\n  requireOk('native-revoke'");
 text=text.replace("return {environment:'SYNTHETIC_NATIVE_SHEETS_COPY'", "var viewHash=NfcCrypto.hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(finalView),Utilities.Charset.UTF_8));\n  return {viewSHA256:viewHash,environment:'SYNTHETIC_NATIVE_SHEETS_COPY'");
 const summary=`result.variant=${JSON.stringify(label)};result.samples=speedSamples;result.totalWallMs=NativeDate.now()-speedStarted;result.syntheticHistoryRows=1200;
result.createdTestFiles=speedBooks.map(function(item){var kind=item.name==='LINE打卡系統'?'出勤':'合成憑證',name='NFC速度隔離測試_${label}_'+kind+'_20261218';item.book.setName(name);return {id:item.book.getId(),name:name};});
`;
 const store='outerSmokeProperties.setProperty("'+prefix+'_RESULT",JSON.stringify(result));';
 if(!text.includes(store))throw Error('RESULT_MARKER_MISSING');
 text=text.replace(store,summary+store);
 new vm.Script(text);return text;
}
const root=path.join(__dirname,'..');
const [target,runId]=process.argv.slice(2);
if(!target||!runId||!/^[A-Z0-9_]{6,50}$/.test(runId))throw Error('Usage: node build-speed-cloud-audit.cjs PRIVATE_OUTPUT UNIQUE_RUN_ID');
const base=fs.readFileSync(path.join(root,'tests/fixtures/performance-baseline-smoke.gs'),'utf8');
const cand=fs.readFileSync(path.join(root,'integration/NfcFormalCloudSmoke.gs'),'utf8');
const out=audit(base,'基準','nfcSpeedBaselineOwner','NFC_SPEED_'+runId+'_BASELINE')+'\n'+audit(cand,'候選','nfcSpeedCandidateOwner','NFC_SPEED_'+runId+'_CANDIDATE').replaceAll("request(A,'PROFILE',{})","request(A,'IDENTITY',{})");
fs.writeFileSync(target,out);console.log(JSON.stringify({bytes:Buffer.byteLength(out),usesExistingCredentials:false,opensOnlyNewlyCreatedTestBooks:true,publicDeploymentNeeded:false}));
