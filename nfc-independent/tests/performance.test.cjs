'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {runNative}=require('./helpers/native-harness.cjs');
const root=path.join(__dirname,'..');
const {measured}=require('./helpers/measured-code.cjs');

const candidate=()=>fs.readFileSync(path.join(root,'integration/NfcFormalCloudSmoke.gs'),'utf8');
test('isolated native benchmark reads less history for open, claim and punch with identical final rows',()=>{
 const baseline=fs.readFileSync(path.join(__dirname,'fixtures/performance-baseline-smoke.gs'),'utf8');
 const old=runNative(measured(baseline,1200)),fast=runNative(measured(candidate(),1200));
 assert.equal(old.receipt.normalRows,1205);assert.equal(fast.receipt.normalRows,1205);
 const rows=run=>[...run.books.values()].find(b=>b.getName()==='LINE打卡系統').getSheetByName('打卡紀錄').getDataRange().getValues();
 assert.deepEqual(rows(fast),rows(old));
 for(const op of ['PROFILE','CLAIM','PUNCH']){
  const a=old.samples.find(s=>s.operation===op),b=fast.samples.find(s=>s.operation===op);
  assert.ok(b.cellsRead<a.cellsRead,JSON.stringify({op,baseline:a,candidate:b}));
 }
});
test('old NFC grant consumption and exact cross-day lookups survive narrow day reads',()=>{
 const script=`
 var historic=request(A,'LOOKUP',{requestId:savedA.requestId});requireOk('old-day-lookup',historic);
 check('old-day-result-preserved',historic.result.date===savedA.date&&historic.result.time===savedA.time);
 var oldRow=JSON.parse(smokeBook.getSheetByName('V2_正常打卡').__rows.find(function(r){return r[0]===savedB.requestId;})[1]);
 check('old-day-grant-not-reused',punch(B,'上班',oldRow.nfc.grantId).code==='SCAN_REQUIRED');
 `;
 const out=runNative(measured(candidate(),100,script));assert.ok(out.receipt.checks.includes('old-day-result-preserved'));
});
module.exports={measured,runNative,candidate};

test('midnight during claim persistence stops before consuming the NFC counter',()=>{
 const scenario=`
 smokeEpoch=Date.parse('2026-12-19T15:59:59Z');var nativeJournal=staffNfcJournal_,flipped=false;
 var credentialBook=SpreadsheetApp.openById(smokeValues.STAFF_NFC_CREDENTIAL_BOOK),before=credentialBook.getSheetByName('NFC手機憑證流水').getLastRow();
 staffNfcJournal_=function(cfg){var base=nativeJournal(cfg);return {read:base.read,append:function(event){if(event.kind==='CLAIM'&&!flipped){flipped=true;advanceSmokeTime(2000);}return base.append(event);}};};
 var reply=request(B,'CLAIM',proof(4));check('claim-midnight-stopped',reply.code==='CLOCK_DAY_CHANGED');
 check('midnight-no-claim-append',credentialBook.getSheetByName('NFC手機憑證流水').getLastRow()===before);staffNfcJournal_=nativeJournal;
 requireOk('same-counter-valid-after-new-scan',request(B,'CLAIM',proof(4)));
 `;
 const r=runNative(measured(candidate(),0,scenario));assert.ok(r.receipt.checks.includes('midnight-no-claim-append'));
});
test('midnight immediately before original clock append rejects the write',()=>{
 const scenario=`
 smokeEpoch=Date.parse('2026-12-19T15:59:59Z');var grantB=claim(B,4),nativeStore=staffNormal_,flipped=false;
 var before=smokeBook.getSheetByName('V2_正常打卡').getLastRow();
 staffNormal_=function(cfg,book){var base=nativeStore(cfg,book);return {read:base.read,transaction:function(fn){return base.transaction(function(tx){return fn(Object.assign({},tx,{create:function(row){if(!flipped){flipped=true;advanceSmokeTime(2000);}return tx.create(row);}}));});}};};
 var reply=punch(B,'上班',grantB);check('punch-midnight-stopped',reply.code==='CLOCK_DAY_CHANGED');
 check('midnight-no-clock-append',smokeBook.getSheetByName('V2_正常打卡').getLastRow()===before);staffNormal_=nativeStore;
 `;
 const r=runNative(measured(candidate(),0,scenario));assert.ok(r.receipt.checks.includes('midnight-no-clock-append'));
});
test('two employees can interleave independent grants without losing either single-use punch',()=>{
 const scenario=`
 advanceSmokeTime(60000);var grantB=claim(B,4),grantA=claim(A,5);
 var b=requireOk('interleaved-B',punch(B,'上班',grantB)),a=requireOk('interleaved-A',punch(A,'中途離開',grantA));
 check('interleaved-own-companies',b.company==='B'&&a.company==='A');
 check('interleaved-both-grants-consumed',punch(B,'上班',grantB).code==='SCAN_REQUIRED'&&punch(A,'中途離開',grantA).code==='SCAN_REQUIRED');
 `;
 const code=measured(candidate(),0,scenario).replace('normal.length===6&&finalView.length===6','normal.length===8&&finalView.length===8');
 const r=runNative(code);assert.equal(r.receipt.normalRows,7);assert.ok(r.receipt.checks.includes('interleaved-both-grants-consumed'));
});
test('NFC replay detection uses immutable request IDs even if historical JSON uses escaped source text',()=>{
 const scenario=String.raw`
 var normal=smokeBook.getSheetByName('V2_正常打卡'),cell=normal.__rows.find(function(r){return r[0]===savedB.requestId;});
 var row=JSON.parse(cell[1]);cell[1]=cell[1].replace('"source":"NFC"','"source":"\u004eFC"');
 check('escaped-source-still-nfc',JSON.parse(cell[1]).source==='NFC');
 check('escaped-original-grant-consumed',punch(B,'上班',row.nfc.grantId).code==='SCAN_REQUIRED');
 `;
 const r=runNative(measured(candidate(),0,scenario));assert.ok(r.receipt.checks.includes('escaped-original-grant-consumed'));
});
