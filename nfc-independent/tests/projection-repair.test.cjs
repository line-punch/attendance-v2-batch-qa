'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('projection repairs a lost shift append once, preserves the original and rejects shift conflicts',()=>{
 const row={requestId:'V2_NFC_'+'a'.repeat(32),employeeId:'FIXTURE',company:'A',date:'2026-12-17',time:'08:30:00',type:'上班',shiftCode:'EARLY'};
 let shiftRows=[['員工ID','日期','類型','當日班別','原申請編號']],locked=false,lose=true,projectionCalls=0;
 const range=(rows,r,c,h,w)=>({getValues:()=>rows.slice(r-1,r-1+h).map(x=>x.slice(c-1,c-1+w)),setValues(values){assert.equal(locked,true);values.forEach((x,i)=>rows[r-1+i]=x.slice());},createTextFinder(id){return {matchEntireCell(){return this;},matchCase(){return this;},findAll:()=>rows.flatMap((x,i)=>i>=r-1&&i<r-1+h&&x[c-1]===id?[{getRow:()=>i+1}]:[])};}});
 const originals=[['REQUEST_ID','ROW_JSON','UTC_TIME'],[row.requestId,JSON.stringify(row),'2026-12-17T00:30:00Z']];
 const normal={getLastRow:()=>originals.length,getRange:(...args)=>range(originals,...args)};
 const shift={getLastRow:()=>shiftRows.length,getLastColumn:()=>5,getRange:(...args)=>range(shiftRows,...args)};
 const ctx=vm.createContext({Date,Utilities:{},NfcRecordEvidence:{valid:()=>true},staffSheet_:()=>normal,staffCheckRow_:()=>{},staffTables_:()=>({}),staffProjectBaseViews_(cfg,book,onlyClock,onlyApps){assert.equal(onlyClock,true);assert.equal(onlyApps,false);projectionCalls++;},staffNfcEnabled_:()=>true,staffLock_(fn){assert.equal(locked,false);locked=true;try{return fn();}finally{locked=false;}},SpreadsheetApp:{flush(){if(lose){lose=false;throw Error('LOST_AFTER_SHIFT_APPEND');}}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../integration/projection.js'),'utf8'),ctx);
 const cfg={p:{getProperty:()=> 'enabled'}},book={getSheetByName:()=>shift};
 assert.throws(()=>ctx.staffNfcEnsureProjection_(cfg,book,row.requestId),/LOST_AFTER_SHIFT_APPEND/);
 assert.equal(shiftRows.length,2);
 ctx.staffNfcEnsureProjection_(cfg,book,row.requestId);ctx.staffNfcEnsureProjection_(cfg,book,row.requestId);
 assert.equal(shiftRows.length,2);assert.equal(originals.length,2);assert.equal(locked,false);assert.equal(projectionCalls,3);
 shiftRows[1][3]='STANDARD';assert.throws(()=>ctx.staffNfcEnsureProjection_(cfg,book,row.requestId),/NFC_SHIFT_CONFLICT/);
 assert.throws(()=>ctx.staffNfcEnsureProjection_(cfg,book,'V2_GPS_bad'),/NFC_REQUEST_INVALID/);
});
