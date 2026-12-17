'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
function harness(){let owner=false,accesses=0;
 const props=new Map([['STAFF_NFC_PILOT_IDS','["CANDIDATE_A"]'],['STAFF_NFC_ADMIN_KEY','ab'.repeat(32)],['STAFF_NFC_TAGS',JSON.stringify({CARD01:{enabled:true,profile:'PICC_ENCRYPTED_EMPTY_MAC',uid:'04DE5F1EACC040',metaKey:'23'.repeat(16),readKey:'51'.repeat(16),replayFloor:-1,siteCodes:['A1']}})]]);
 const cfg={p:{getProperty:key=>props.get(key)}};
 const context=vm.createContext({Session:{getActiveUser:()=>({getEmail:()=>owner?'owner@example.invalid':''}),getEffectiveUser:()=>({getEmail:()=> 'owner@example.invalid'})},staffSettings_:()=>cfg,staffCanWrite_:()=>true,staffShiftIds_:()=>[],staffTables_:c=>{accesses++;c._clockRequestRoster=[{employeeId:'CANDIDATE_A',name:'隔離甲'}];return {bindings:{employees:[{employeeId:'CANDIDATE_A',company:'A',active:true,allowedCodes:['A1']}]},sites:[{code:'A1',name:'現場 A',company:'A'}]};},SpreadsheetApp:{openById(){throw Error('NO_BOOK_READ_EXPECTED');}}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../integration/gas-adapter.js'),'utf8'),context);
 return {context,props,cfg,setOwner:()=>owner=true,accesses:()=>accesses};}
test('formal route is off by default and requires both pilot activation and reader readiness',()=>{
 const h=harness();assert.equal(h.context.nfcCall({}).code,'FEATURE_DISABLED');h.props.set('STAFF_NFC_ENABLED','pilot');assert.equal(h.context.nfcCall({}).code,'FEATURE_DISABLED');
 assert.equal(h.accesses(),0);for(const reply of [h.context.nfcOwnerRoster(),h.context.nfcOwnerIssueCode('CANDIDATE_A','1'.repeat(32)),h.context.nfcOwnerDevices(),h.context.nfcOwnerRevoke('device_fixture_001')])assert.equal(reply.code,'OWNER_REQUIRED');
 assert.equal(h.accesses(),0);assert.throws(()=>h.context.staffNfcPrepareOwner(),/OWNER_REQUIRED/);
});
test('formal configuration refuses factory keys and unknown pilot staff',()=>{
 const h=harness();h.setOwner();assert.equal(h.context.nfcOwnerRoster().ok,true);
 h.props.set('STAFF_NFC_ADMIN_KEY','0'.repeat(64));assert.throws(()=>h.context.staffNfcConfig_(h.cfg),/NFC_CONFIG_INVALID/);
 h.props.set('STAFF_NFC_ADMIN_KEY','ab'.repeat(32));const tags=JSON.parse(h.props.get('STAFF_NFC_TAGS'));tags.CARD01.metaKey='0'.repeat(32);h.props.set('STAFF_NFC_TAGS',JSON.stringify(tags));
 assert.throws(()=>h.context.staffNfcConfig_(h.cfg),/NFC_TAG_CONFIG_INVALID/);
 h.props.set('STAFF_NFC_PILOT_IDS','["UNKNOWN"]');assert.throws(()=>h.context.staffNfcConfig_(h.cfg),/NFC_PILOT_INVALID/);
});
