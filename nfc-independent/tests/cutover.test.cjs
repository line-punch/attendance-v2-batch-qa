'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
test('private handover freezes only CARD01 and preserves the highest verified counter without exporting management keys',()=>{
 let owner=false,events=[{kind:'CLAIM',data:{tagId:'CARD01',counter:18}},{kind:'CLAIM',data:{tagId:'T01',counter:999}},{kind:'CLAIM',data:{tagId:'CARD01',counter:21}}],logs=[];
 const p=new Map([['NFC_MODE','ISOLATED_TEST'],['NFC_TEST_TAGS',JSON.stringify({CARD01:{enabled:true,uid:'0432223A9B2390',profile:'PICC_ENCRYPTED_EMPTY_MAC',metaKey:'ab'.repeat(16),readKey:'cd'.repeat(16)},T01:{enabled:true}})]]);
 const ctx=vm.createContext({Date,Session:{getActiveUser:()=>({getEmail:()=>owner?'owner':''}),getEffectiveUser:()=>({getEmail:()=> 'owner'})},PropertiesService:{getScriptProperties:()=>({getProperty:k=>p.get(k),setProperty:(k,v)=>p.set(k,v)})},nfcStore_:()=>({transaction:fn=>fn(events)}),console:{log:s=>logs.push(s)}});
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../integration/cutover-test-owner.js'),'utf8'),ctx);
 assert.throws(()=>ctx.nfcFreezeCard01ForFormalOwner(),/OWNER_REQUIRED/);owner=true;assert.equal(ctx.nfcFreezeCard01ForFormalOwner(),undefined);
 let packet=JSON.parse(p.get('NFC_FORMAL_CUTOVER_PACKET'));assert.equal(packet.tag.replayFloor,21);assert.equal(JSON.parse(p.get('NFC_TEST_TAGS')).CARD01.enabled,false);assert.equal(JSON.parse(p.get('NFC_TEST_TAGS')).T01.enabled,true);assert.equal(JSON.stringify(packet).includes('keys'),false);assert.equal(logs.join('').includes('abab'),false);
 events=[];ctx.nfcFreezeCard01ForFormalOwner();assert.equal(JSON.parse(p.get('NFC_FORMAL_CUTOVER_PACKET')).tag.replayFloor,21);
});
