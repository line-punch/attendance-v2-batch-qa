'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const root=path.join(__dirname,'..'),read=f=>fs.readFileSync(path.join(root,f),'utf8');
function routing({until=null,pathName='/attendance-v2-batch-qa/nfc-independent/',hash='#t=CARD01&e=123&c=456',pending=null}={}){
 const local=new Map(),session=new Map();let replaced=null;const now=Date.parse('2026-12-18T05:30:00Z');
 if(until!==null)local.set('yc-nfc-rehearsal-mode-v1',JSON.stringify({v:1,until:now+until}));if(pending)session.set('yc-nfc-staff-pending',pending);
 const storage=m=>({getItem:k=>m.get(k)||null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)});
 const ctx=vm.createContext({window:{},URL,Date:{now:()=>now},localStorage:storage(local),sessionStorage:storage(session),location:{pathname:pathName,hash,href:'https://line-punch.github.io'+pathName+hash,replace:url=>{replaced=url;}}});
 vm.runInContext(read('practice-route.js'),ctx);return {ctx,local,session,replaced:()=>replaced};
}
test('real-card root opts in to the isolated route only for a short active browser session',()=>{
 const off=routing();assert.equal(off.replaced(),null);const h=routing({until:60000});assert.equal(h.replaced(),'https://line-punch.github.io/attendance-v2-batch-qa/nfc-independent/practice/#t=CARD01&e=123&c=456');assert.equal(h.ctx.window.NFC_REHEARSAL_REDIRECTING,true);
 const unrelated=routing({until:60000,pathName:'/another-project/'});assert.equal(unrelated.replaced(),null);
 const leaf=routing({until:60000,pathName:'/attendance-v2-batch-qa/nfc-independent/practice/'});assert.equal(leaf.replaced(),null);
});
test('expired or forged long browser sessions cannot keep a phone in rehearsal',()=>{
 for(const until of [-1,0,20*60000+1]){const h=routing({until});assert.equal(h.replaced(),null);assert.equal(h.local.size,0);}
 const h=routing({until:60000});h.ctx.window.NfcRehearsal.clear();assert.equal(h.local.size,0);
});
test('unresolved original formal requests block rehearsal rather than discarding them',()=>{
 const original=JSON.stringify({operation:'PUNCH',requestId:'original_formal_request'}),h=routing({until:60000,pending:original});assert.equal(h.replaced(),null);assert.throws(()=>h.ctx.window.NfcRehearsal.start(),/正式打卡結果待確認/);assert.equal(h.session.get('yc-nfc-staff-pending'),original);
});
test('a redirected formal app exits before touching a credential or sending a request',async()=>{
 const c=vm.createContext({window:{NFC_REHEARSAL_REDIRECTING:true},document:{getElementById(){throw Error('FORMAL_APP_RAN');}}});await vm.runInContext(read('app.js'),c);
});
function testConfig(){let owner=false,issued=0;const now=Date.parse('2026-12-18T05:30:00Z');const p=new Map([['NFC_MODE','ISOLATED_TEST'],['NFC_ADMIN_KEY','ab'.repeat(32)],['NFC_TEST_TAGS',JSON.stringify({CARD01:{enabled:false,uid:'0432223A9B2390'},T01:{enabled:true}})]]);
 const c=vm.createContext({Date:{now:()=>now},Session:{getActiveUser:()=>({getEmail:()=>owner?'owner':''}),getEffectiveUser:()=>({getEmail:()=> 'owner'})},PropertiesService:{getScriptProperties:()=>({getProperty:k=>p.get(k),setProperty:(k,v)=>p.set(k,v)})},nfcOwnerIssueCode:()=>{issued++;return {ok:true,result:{employeeId:'TEST001',code:'cd'.repeat(32)}};}});
 vm.runInContext(read('server/gas-adapter.js').replace(/function nfcOwnerIssueCode\(requestId\) \{[\s\S]*?\n\}/,''),c);vm.runInContext(read('server/rehearsal.js'),c);return {c,p,now,owner:()=>owner=true,issued:()=>issued};
}
test('only the owner can open a temporary test-only card window and issue TEST001 enrollment',()=>{
 const h=testConfig();assert.equal(h.c.nfcOwnerRehearsalIssueCode('1'.repeat(32)).code,'OWNER_REQUIRED');assert.equal(h.p.has('NFC_REHEARSAL_UNTIL'),false);h.owner();assert.equal(h.c.nfcOwnerRehearsalIssueCode('bad').code,'INVALID_INPUT');assert.equal(h.issued(),0);
 const reply=h.c.nfcOwnerRehearsalIssueCode('1'.repeat(32));assert.equal(reply.result.employeeId,'TEST001');assert.equal(Number(h.p.get('NFC_REHEARSAL_UNTIL')),h.now+30*60000);assert.equal(h.c.nfcConfig_().tags.CARD01.enabled,true);assert.equal(JSON.parse(h.p.get('NFC_TEST_TAGS')).CARD01.enabled,false);assert.equal(h.c.nfcConfig_().environment,'ISOLATED_TEST');assert.deepEqual(Object.keys(h.c.nfcConfig_().employees),['TEST001']);
 h.p.set('NFC_REHEARSAL_UNTIL',String(h.now-1));assert.equal(h.c.nfcConfig_().tags.CARD01.enabled,false);
 h.p.set('NFC_REHEARSAL_UNTIL',String(h.now+31*60000));assert.equal(h.c.nfcConfig_().tags.CARD01.enabled,false);
 assert.equal([...h.p.keys()].some(k=>k.startsWith('STAFF_')),false);
});
test('practice assets point only to the isolated endpoint and keep credential and pending stores separate',()=>{
 const config=read('practice/config.js'),html=read('practice/index.html'),app=read('practice/app.js');
 assert.match(config,/AKfycbztDxFWL1ExboJcyLSW6mL9BD18Xu1rphAgPzZ1ZQCakXGUm6bylMNG2yCfqR2COQGuyA/);assert.doesNotMatch(config,/AKfycbyg1E8211RUW/);
 assert.match(read('practice/auth.js'),/yc-nfc-rehearsal-v1/);assert.doesNotMatch(read('practice/auth.js'),/yc-nfc-staff-v1/);
 assert.match(app,/yc-nfc-rehearsal-pending/);assert.doesNotMatch(app,/yc-nfc-staff-pending|OWNER_ISSUE/);assert.match(html,/不會寫入正式出勤/);assert.match(html,/exitPractice/);assert.doesNotMatch(html,/id="adminKey"|id="generate"/);new vm.Script(app);
});
test('practice phone can claim and save a test punch, then exit without clearing the formal credential',async()=>{
 const html=read('practice/index.html'),nodes=new Map(),calls=[],storage=new Map([['formal_credential_marker','preserve']]);let cleared=0,replaced=null,serial=0;
 class Element{constructor(){this.hidden=false;this.disabled=false;this.value='';this.textContent='';this.dataset={};this.events={};}addEventListener(n,f){this.events[n]=f;}click(){this.events.click?.();}}
 for(const m of html.matchAll(/id="([^"]+)"/g))nodes.set(m[1],new Element());const punch=new Element();punch.dataset.type='上班';
 const profile={employeeId:'TEST001',name:'NFC測試員工',date:'2026-12-18',allowed:['上班'],shiftEligible:false};
 const ctx=vm.createContext({Date,setTimeout:()=>0,window:{NFC_TEST_ENDPOINT:'isolated',addEventListener(){}},NfcRehearsal:{active:()=>({until:Date.now()+60000}),clear:()=>cleared++,start(){}},document:{getElementById:id=>nodes.get(id),querySelectorAll:()=>[punch],addEventListener(){}},location:{pathname:'/nfc-independent/practice/',hash:'#t=CARD01&e='+'1'.repeat(32)+'&c='+'2'.repeat(16),replace:u=>replaced=u},history:{replaceState(){}},URLSearchParams,sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},NfcAuth:{load:async()=>({deviceId:'test_phone_fixture'}),random:n=>(++serial).toString(16).padStart(n*2,'0'),signed:async(_,operation,args,requestId)=>({operation,args,requestId})},NfcTransport:()=>async r=>{calls.push(r);if(r.operation==='PROFILE')return {ok:true,result:profile};if(r.operation==='CLAIM')return {ok:true,result:{grantId:'test_grant_fixture'}};if(r.operation==='PUNCH')return {ok:true,result:{requestId:r.requestId,employeeId:'TEST001',source:'NFC',date:profile.date,time:'13:01:00',type:'上班'}};throw Error('FORBIDDEN_OPERATION');}});
 await vm.runInContext(read('practice/app.js'),ctx);assert.equal(nodes.get('practiceGate').hidden,true);nodes.get('scan').click();await new Promise(r=>setImmediate(r));punch.click();await new Promise(r=>setImmediate(r));assert.match(nodes.get('status').textContent,/已保存測試打卡/);assert.equal(calls.filter(r=>r.operation==='PUNCH').length,1);assert.equal(storage.has('yc-nfc-rehearsal-pending'),false);nodes.get('exitPractice').click();assert.equal(cleared,1);assert.equal(replaced,'../');assert.equal(storage.get('formal_credential_marker'),'preserve');
});
