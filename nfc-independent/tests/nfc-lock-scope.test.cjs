'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {runNative}=require('./helpers/native-harness.cjs');
test('all critical NFC sheet reads and projection readbacks begin after the shared lease; the previous pre-lock adapter fails this contract',()=>{
 let source=fs.readFileSync(path.join(__dirname,'../integration/NfcFormalCloudSmoke.gs'),'utf8');
 source=source.replace('return nfcCall(r);',"leaseAudit.checking=operation!=='IDENTITY';try{return nfcCall(r);}finally{leaseAudit.checking=false;}");
 const passed=runNative(source);assert.equal(passed.receipt.productionWrites,0);assert.ok(passed.receipt.checks.includes('native-view-repair'));
 const old=fs.readFileSync(path.join(__dirname,'fixtures/performance-baseline-smoke.gs'),'utf8');
 const from=old.indexOf('function nfcCall('),to=old.indexOf('\nfunction nfcOwnerRoster',from);assert.ok(from>0&&to>from);
 const oldFn=old.slice(from,to),a=source.indexOf('function nfcCall('),b=source.indexOf('\nfunction nfcOwnerRoster',a);
 assert.throws(()=>runNative(source.slice(0,a)+oldFn+source.slice(b)),/native-enroll-1:SERVICE_UNAVAILABLE/);
});
test('GPS shared original headers are read inside the write lock; a pre-lock header adapter violates the same contract',()=>{
 function guarded(source){const a=source.indexOf('  function gps(employeeId,type,requestId){'),b=source.indexOf('\n  enroll(A,1);',a);assert.ok(a>0&&b>a);let fn=source.slice(a,b);fn=fn.replace('function gps(employeeId,type,requestId){',"function gps(employeeId,type,requestId){leaseAudit.checking=true;try{").replace('return result;}',"return result;}finally{leaseAudit.checking=false;}}");return source.slice(0,a)+fn+source.slice(b);}
 const current=fs.readFileSync(path.join(__dirname,'../integration/NfcFormalCloudSmoke.gs'),'utf8');assert.equal(runNative(guarded(current)).receipt.productionWrites,0);
 const old=fs.readFileSync(path.join(__dirname,'fixtures/performance-baseline-smoke.gs'),'utf8');assert.throws(()=>runNative(guarded(old)),/SENSITIVE_READ_BEFORE_LOCK:V2_正常打卡/);
});
