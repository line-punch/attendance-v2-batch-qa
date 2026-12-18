'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {runNative}=require('./helpers/native-harness.cjs'),{measured}=require('./helpers/measured-code.cjs'),{withMaintenance,writer}=require('./helpers/maintenance-code.cjs');
const source=()=>fs.readFileSync(path.join(__dirname,'../integration/NfcFormalCloudSmoke.gs'),'utf8');
function run(scenario,{normal=5,view=5}={}){
 let code=measured(withMaintenance(source()),0,writer+scenario);
 code=code.replace('normal.length===6&&finalView.length===6',`normal.length===${normal+1}&&finalView.length===${view+1}`);
 return runNative(code);
}
test('lookup of a corrected NFC original cannot append the old uncorrected time',()=>{
 const r=run(`
 correction(A,savedA.date,[{requestId:savedA.requestId,type:'下班',time:'10:00:00',void:false}],[]);
 var before=smokeBook.getSheetByName('打卡紀錄').getLastRow(),reply=requireOk('corrected-original-lookup',request(A,'LOOKUP',{requestId:savedA.requestId}));
 check('corrected-projection-current',reply.exportProjection==='CURRENT');
 var rows=smokeBook.getSheetByName('打卡紀錄').getDataRange().getValues();check('no-old-time-resurrected',rows.length===before&&rows.filter(function(r){return r[3]===A&&r[5]==='下班'&&r[2]==='09:31:00';}).length===0);
 `);assert.ok(r.receipt.checks.includes('no-old-time-resurrected'));
});
test('lookup of a voided NFC original cannot restore the voided attendance',()=>{
 const r=run(`
 correction(A,savedA.date,[{requestId:savedA.requestId,type:'下班',time:savedA.time,void:true}],[]);
 var before=smokeBook.getSheetByName('打卡紀錄').getLastRow();requireOk('void-original-lookup',request(A,'LOOKUP',{requestId:savedA.requestId}));
 check('void-not-resurrected',smokeBook.getSheetByName('打卡紀錄').getLastRow()===before);
 `,{view:4});assert.ok(r.receipt.checks.includes('void-not-resurrected'));
});
test('an administrator manual clock-in allows NFC clock-out without inventing a normal clock-in',()=>{
 const r=run(`
 var today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);correction(B,today,[],[{type:'上班',time:'08:30'}]);
 advanceSmokeTime(60000);var claimResult=requireOk('manual-in-claim',request(B,'CLAIM',proof(4)));check('manual-in-out-enabled',claimResult.profile.allowed.indexOf('下班')>=0);
 var saved=requireOk('manual-in-nfc-out',punch(B,'下班',claimResult.grantId));check('manual-in-projection-current',saved.exportProjection==='CURRENT');
 var normals=smokeBook.getSheetByName('V2_正常打卡').getDataRange().getValues().slice(1).map(function(r){return JSON.parse(r[1]);});check('manual-in-not-faked',normals.filter(function(r){return r.employeeId===B&&r.date===today&&r.type==='上班';}).length===0);
 `,{normal:6,view:6});assert.ok(r.receipt.checks.includes('manual-in-not-faked'));
});
test('the old 11-column view expands once without changing columns A through K or duplicating rows',()=>{
 const r=run(`
 var view=smokeBook.getSheetByName('打卡紀錄');view.deleteColumn(12);var before=view.getDataRange().getValues();requireOk('old-eleven-first',request(B,'LOOKUP',{requestId:savedB.requestId}));requireOk('old-eleven-second',request(B,'LOOKUP',{requestId:savedB.requestId}));
 var after=view.getDataRange().getValues();check('old-eleven-upgraded',view.getLastColumn()===12&&after[0][11]==='出勤段次');check('old-eleven-preserved',JSON.stringify(before)===JSON.stringify(after.map(function(r){return r.slice(0,11);})));
 `);assert.ok(r.receipt.checks.includes('old-eleven-preserved'));
});
