'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'../integration/frontend-candidate'),settle=()=>new Promise(resolve=>setImmediate(resolve));
async function page({enrolled=true,projectionPending=false,profileGate=null,profileFails=false}={}){
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),nodes=new Map(),events=new Map(),calls=[],storage=new Map();let serial=0,blurred=0,persisted=0;
 class Element{constructor(){this.disabled=false;this.hidden=false;this.value='';this.textContent='';this.events={};this.dataset={};this.scrolled=0;}addEventListener(name,fn){this.events[name]=fn;}click(){return this.events.click?.();}scrollIntoView(){this.scrolled++;}blur(){blurred++;}}
 for(const match of html.matchAll(/id="([^"]+)"/g))nodes.set(match[1],new Element());
 const buttons=['上班','下班','中途離開','返回'].map(type=>{const e=new Element();e.dataset.type=type;return e;});
 const location={pathname:'/nfc-independent/',hash:'#t=CARD01&e='+'1'.repeat(32)+'&c='+'2'.repeat(16)};
 const profile={employeeId:'CANDIDATE_A',name:'隔離甲',company:'A',date:'2026-12-17',allowed:['上班'],shiftEligible:false,todayShift:null};
 const receipt={requestId:null,employeeId:profile.employeeId,source:'NFC',date:profile.date,time:'08:30:00',type:'上班'};
 const document={getElementById:id=>nodes.get(id)||null,querySelectorAll:()=>buttons,addEventListener(){},activeElement:nodes.get('code')};
 const context=vm.createContext({window:{NFC_TEST_ENDPOINT:'fixture',NFC_OWNER_URL:'https://script.google.com/macros/s/FIXTURE/exec?nfcSetup=1',addEventListener:(name,fn)=>events.set(name,fn)},document,location,URLSearchParams,
 history:{replaceState(_,__,pathname){location.pathname=pathname;location.hash='';}},sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
 NfcAuth:{load:async()=>enrolled?{deviceId:'fixture_phone_00001'}:null,save:async()=>{persisted++;},random:size=>(++serial).toString(16).padStart(size*2,'0'),importKey:async()=>({key:true}),signed:async(_,operation,args,requestId)=>({operation,args,requestId})},
 NfcTransport:()=>async request=>{calls.push(request);switch(request.operation){case 'PROFILE':if(receipt.requestId&&profileGate)await profileGate;if(receipt.requestId&&profileFails)throw Error('network lost after saved receipt');return {ok:true,result:profile};case 'ENROLL':return {ok:true,result:{employeeId:profile.employeeId}};case 'CLAIM':return {ok:true,result:{grantId:'fixture_grant_000001',date:profile.date}};case 'PUNCH':receipt.requestId=request.requestId;return {ok:true,result:{...receipt,exportProjection:projectionPending?'PENDING':'CURRENT'}};case 'LOOKUP':return {ok:true,result:{...receipt,eventKind:'PUNCH',exportProjection:'CURRENT'}};default:throw Error('UNEXPECTED_PUBLIC_ADMIN_OPERATION');}}});
 await vm.runInContext(fs.readFileSync(path.join(root,'app.js'),'utf8'),context);
 return {nodes,calls,storage,buttons,stats:()=>({blurred,persisted}),async click(id){nodes.get(id).click();await settle();},async punch(){buttons[0].click();await settle();}};
}
test('formal phone registration dismisses the keyboard, signs a scoped request and shows the roster company',async()=>{
 const p=await page({enrolled:false});p.nodes.get('code').value='e1'.repeat(32);await p.click('register');
 assert.equal(p.stats().blurred,1);assert.equal(p.stats().persisted,1);assert.equal(p.nodes.get('company').textContent,'A');
 assert.match(p.calls.find(r=>r.operation==='ENROLL').requestId,/^V2_NFC_[a-f0-9]{32}$/);assert.equal(p.nodes.get('ownerLink').href.endsWith('?nfcSetup=1'),true);
 assert.equal(p.calls.some(r=>r.operation.startsWith('OWNER')||r.operation==='ISSUE'),false);assert.ok(p.nodes.get('status').scrolled>0);
});
test('a saved formal clock with pending projection retains the same request until lookup repairs the original view',async()=>{
 const p=await page({projectionPending:true});await p.click('scan');await p.punch();
 const original=p.calls.find(r=>r.operation==='PUNCH');assert.match(original.requestId,/^V2_NFC_[a-f0-9]{32}$/);
 assert.equal(JSON.parse(p.storage.get('yc-nfc-staff-pending')).requestId,original.requestId);
 assert.match(p.nodes.get('status').textContent,/打卡已保存/);assert.match(p.nodes.get('lookup').textContent,/查核原單/);
 await p.click('lookup');assert.equal(p.storage.has('yc-nfc-staff-pending'),false);
 assert.equal(p.calls.filter(r=>r.operation==='PUNCH').length,1);assert.equal(p.calls.find(r=>r.operation==='LOOKUP').args.requestId,original.requestId);
 assert.match(p.nodes.get('status').textContent,/已保存打卡/);assert.doesNotMatch(p.nodes.get('status').textContent,/待更新/);
});

test('durable success appears before a delayed follow-up profile while all new punches remain blocked',async()=>{
 let release;const gate=new Promise(resolve=>{release=resolve;});const p=await page({profileGate:gate});
 await p.click('scan');await p.punch();
 assert.match(p.nodes.get('status').textContent,/已保存打卡/);
 assert.equal(p.buttons.every(b=>b.disabled),true);assert.equal(p.calls.filter(r=>r.operation==='PUNCH').length,1);
 release();await settle();assert.match(p.nodes.get('status').textContent,/已保存打卡/);
 assert.equal(p.buttons.every(b=>b.disabled),true,'a new physical scan is still required');
});
test('a failed follow-up profile cannot erase a validated saved receipt or create a second punch',async()=>{
 const p=await page({profileFails:true});await p.click('scan');await p.punch();
 assert.match(p.nodes.get('status').textContent,/已保存打卡/);assert.match(p.nodes.get('status').textContent,/狀態尚未更新/);
 assert.equal(p.calls.filter(r=>r.operation==='PUNCH').length,1);assert.equal(p.buttons.every(b=>b.disabled),true);
});
