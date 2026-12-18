'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {runNative}=require('./helpers/native-harness.cjs'),{measured}=require('./helpers/measured-code.cjs');
const source=()=>fs.readFileSync(path.join(__dirname,'../integration/NfcFormalCloudSmoke.gs'),'utf8');
test('lost reply after the single view append repairs the same original without duplicating any rows',()=>{
 const scenario=`
 var viewSheet=smokeBook.getSheetByName('打卡紀錄'),before=viewSheet.getLastRow(),flushBefore=SpreadsheetApp.flush;
 viewSheet.__rows.pop();var failOnce=true;
 SpreadsheetApp.flush=function(){if(failOnce&&viewSheet.getLastRow()===before){failOnce=false;throw Error('LOST_AFTER_VIEW_APPEND');}return flushBefore();};
 var partial=request(A,'LOOKUP',{requestId:lostId});check('view-loss-pending',partial.ok&&partial.result.exportProjection==='PENDING');
 SpreadsheetApp.flush=flushBefore;
 var repaired=request(A,'LOOKUP',{requestId:lostId});check('view-loss-repaired',repaired.ok&&repaired.result.exportProjection==='CURRENT');
 check('one-view-row-only',viewSheet.getLastRow()===before);
 `;
 const r=runNative(measured(source(),0,scenario));assert.ok(r.receipt.checks.includes('view-loss-repaired'));assert.equal(r.receipt.normalRows,5);
});
test('lost shift append repairs exactly once, while conflicting shifts and immutable view collisions fail closed',()=>{
 const scenario=`
 smokeValues.STAFF_SHIFT_ENABLED='enabled';var flushBefore=SpreadsheetApp.flush,failOnce=true;
 SpreadsheetApp.flush=function(){var sh=smokeBook.getSheetByName('V2_每日班別');if(failOnce&&sh&&sh.getLastRow()===2){failOnce=false;throw Error('LOST_AFTER_SHIFT_APPEND');}return flushBefore();};
 var partial=request(B,'LOOKUP',{requestId:savedB.requestId});check('shift-loss-pending',partial.ok&&partial.result.exportProjection==='PENDING');
 SpreadsheetApp.flush=flushBefore;var repaired=request(B,'LOOKUP',{requestId:savedB.requestId});
 check('shift-loss-repaired',repaired.ok&&repaired.result.exportProjection==='CURRENT');
 var sh=smokeBook.getSheetByName('V2_每日班別');check('one-shift-row-only',sh.getLastRow()===2);
 sh.__rows[1][3]='EARLY';var conflict=request(B,'LOOKUP',{requestId:savedB.requestId});check('shift-conflict-not-overwritten',conflict.ok&&conflict.result.exportProjection==='PENDING'&&sh.__rows[1][3]==='EARLY');
 sh.__rows[1][3]='STANDARD';
 var view=smokeBook.getSheetByName('打卡紀錄'),target=view.__rows.find(function(r){return r[3]===B&&r[10]==='NFC';});target[10]='GPS';
 var collision=request(B,'LOOKUP',{requestId:savedB.requestId});check('gps-conflict-not-overwritten',collision.ok&&collision.result.exportProjection==='PENDING'&&target[10]==='GPS');target[10]='NFC';
 `;
 const r=runNative(measured(source(),0,scenario));assert.ok(r.receipt.checks.includes('shift-loss-repaired'));assert.ok(r.receipt.checks.includes('gps-conflict-not-overwritten'));
});
