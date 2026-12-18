'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'../integration/frontend-candidate'),settle=()=>new Promise(resolve=>setImmediate(resolve));
async function page({enrolled=true,projectionPending=false,profileGate=null,profileFails=false,hasProof=true,claimUnknown=false,claimInvalid=false,legacyClient=false,legacyBackend=false}={}){
 const clientRoot=legacyClient?path.join(__dirname,'fixtures/legacy-formal-client'):root;const html=fs.readFileSync(path.join(clientRoot,'index.html'),'utf8'),nodes=new Map(),events=new Map(),calls=[],storage=new Map();let serial=0,blurred=0,persisted=0;
 class Element{constructor(){this.disabled=false;this.hidden=false;this.value='';this.textContent='';this.events={};this.dataset={};this.scrolled=0;}addEventListener(name,fn){this.events[name]=fn;}click(){return this.events.click?.();}scrollIntoView(){this.scrolled++;}blur(){blurred++;}}
 for(const match of html.matchAll(/id="([^"]+)"/g))nodes.set(match[1],new Element());
 const buttons=['上班','下班','中途離開','返回'].map(type=>{const e=new Element();e.dataset.type=type;return e;});
 const location={pathname:'/nfc-independent/',hash:hasProof?'#t=CARD01&e='+'1'.repeat(32)+'&c='+'2'.repeat(16):''};
 const profile={employeeId:'CANDIDATE_A',name:'隔離甲',company:'A',date:'2026-12-17',allowed:['上班'],shiftEligible:false,todayShift:null};
 const receipt={requestId:null,employeeId:profile.employeeId,source:'NFC',date:profile.date,time:'08:30:00',type:'上班'};
 const document={getElementById:id=>nodes.get(id)||null,querySelectorAll:()=>buttons,addEventListener(){},activeElement:nodes.get('code')};
 const context=vm.createContext({window:{NFC_TEST_ENDPOINT:'fixture',NFC_OWNER_URL:'https://script.google.com/macros/s/FIXTURE/exec?nfcSetup=1',addEventListener:(name,fn)=>events.set(name,fn)},document,location,URLSearchParams,
 history:{replaceState(_,__,pathname){location.pathname=pathname;location.hash='';}},sessionStorage:{getItem:key=>storage.get(key),setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
 NfcAuth:{load:async()=>enrolled?{deviceId:'fixture_phone_00001'}:null,save:async()=>{persisted++;},random:size=>(++serial).toString(16).padStart(size*2,'0'),importKey:async()=>({key:true}),signed:async(_,operation,args,requestId)=>({operation,args,requestId})},
 NfcTransport:()=>async request=>{calls.push(request);switch(request.operation){case 'IDENTITY':if(legacyBackend)return {ok:false,code:'OPERATION_DENIED'};case 'PROFILE':if(receipt.requestId&&profileGate)await profileGate;if(receipt.requestId&&profileFails)throw Error('network lost after saved receipt');return {ok:true,result:request.operation==='IDENTITY'?{...profile,allowed:[],todayShift:null,needsPolicy:true}:profile};case 'ENROLL':return {ok:true,result:{employeeId:profile.employeeId}};case 'CLAIM':if(claimUnknown)return {ok:false,code:'RESULT_UNKNOWN'};return {ok:true,result:{grantId:claimInvalid?'bad':'fixture_grant_000001',date:profile.date,...(legacyBackend?{}:{profile})}};case 'PUNCH':receipt.requestId=request.requestId;return {ok:true,result:{...receipt,exportProjection:projectionPending?'PENDING':'CURRENT'}};case 'LOOKUP':if(claimUnknown)return {ok:true,result:{grantId:'fixture_grant_000001',date:profile.date,profile,eventKind:'CLAIM'}};return {ok:true,result:{...receipt,eventKind:'PUNCH',exportProjection:'CURRENT'}};default:throw Error('UNEXPECTED_PUBLIC_ADMIN_OPERATION');}}});
 await vm.runInContext(fs.readFileSync(path.join(clientRoot,'app.js'),'utf8'),context);
 return {nodes,calls,storage,buttons,location,events,stats:()=>({blurred,persisted}),async click(id){nodes.get(id).click();await settle();},async punch(){buttons[0].click();await settle();}};
}
test('formal phone registration dismisses the keyboard, signs a scoped request and shows the roster company',async()=>{
 const p=await page({enrolled:false});p.nodes.get('code').value='e1'.repeat(32);await p.click('register');
 assert.equal(p.stats().blurred,1);assert.equal(p.stats().persisted,1);assert.equal(p.nodes.get('company').textContent,'A');
 assert.match(p.calls.find(r=>r.operation==='ENROLL').requestId,/^V2_NFC_[a-f0-9]{32}$/);assert.equal(p.nodes.get('ownerLink').href.endsWith('?nfcSetup=1'),true);
 assert.equal(p.calls.some(r=>r.operation.startsWith('OWNER')||r.operation==='ISSUE'),false);assert.ok(p.nodes.get('status').scrolled>0);
});
test('a saved formal clock with pending projection retains the same request until lookup repairs the original view',async()=>{
 const p=await page({projectionPending:true});await p.punch();
 const original=p.calls.find(r=>r.operation==='PUNCH');assert.match(original.requestId,/^V2_NFC_[a-f0-9]{32}$/);
 assert.equal(JSON.parse(p.storage.get('yc-nfc-staff-pending')).requestId,original.requestId);
 assert.match(p.nodes.get('status').textContent,/打卡已保存/);assert.match(p.nodes.get('lookup').textContent,/查核原單/);
 await p.click('lookup');assert.equal(p.storage.has('yc-nfc-staff-pending'),false);
 assert.equal(p.calls.filter(r=>r.operation==='PUNCH').length,1);assert.equal(p.calls.find(r=>r.operation==='LOOKUP').args.requestId,original.requestId);
 assert.match(p.nodes.get('status').textContent,/已保存打卡/);assert.doesNotMatch(p.nodes.get('status').textContent,/待更新/);
});

test('durable success appears before a delayed follow-up profile while all new punches remain blocked',async()=>{
 let release;const gate=new Promise(resolve=>{release=resolve;});const p=await page({profileGate:gate});
 await p.punch();
 assert.match(p.nodes.get('status').textContent,/已保存打卡/);
 assert.equal(p.buttons.every(b=>b.disabled),true);assert.equal(p.calls.filter(r=>r.operation==='PUNCH').length,1);
 release();await settle();assert.match(p.nodes.get('status').textContent,/已保存打卡/);
 assert.equal(p.buttons.every(b=>b.disabled),true,'a new physical scan is still required');
});
test('a failed follow-up profile cannot erase a validated saved receipt or create a second punch',async()=>{
 const p=await page({profileFails:true});await p.punch();
 assert.match(p.nodes.get('status').textContent,/已保存打卡/);assert.match(p.nodes.get('status').textContent,/狀態尚未更新/);
 assert.equal(p.calls.filter(r=>r.operation==='PUNCH').length,1);assert.equal(p.buttons.every(b=>b.disabled),true);
});

test('a fresh scan opens ready to punch in one CLAIM and never punches automatically',async()=>{
 const p=await page();assert.equal(p.calls[0].operation,'CLAIM');assert.equal(p.calls.length,1);assert.equal(p.buttons[0].disabled,false);assert.equal(p.nodes.has('scan'),false);
});
test('opening without a physical scan only reads identity and cannot enable a punch',async()=>{const p=await page({hasProof:false});assert.equal(p.calls[0].operation,'IDENTITY');assert.equal(p.buttons.every(b=>b.disabled),true);});

test('an uncertain automatic claim is looked up as the same original instead of consumed a second time',async()=>{
 const p=await page({claimUnknown:true});const pending=JSON.parse(p.storage.get('yc-nfc-staff-pending'));assert.equal(pending.operation,'CLAIM');
 assert.equal(p.buttons.every(b=>b.disabled),true);await p.click('lookup');
 assert.equal(p.calls.filter(r=>r.operation==='CLAIM').length,1);assert.equal(p.calls.find(r=>r.operation==='LOOKUP').args.requestId,pending.requestId);
 assert.equal(p.buttons[0].disabled,false);assert.equal(p.calls.some(r=>r.operation==='PUNCH'),false);
});
test('a fresh fragment on an existing tab is verified automatically without a separate confirmation',async()=>{
 const p=await page();p.location.hash='#t=CARD01&e='+'3'.repeat(32)+'&c='+'4'.repeat(16);p.events.get('hashchange')();await settle();
 assert.equal(p.calls.filter(r=>r.operation==='CLAIM').length,2);assert.equal(p.location.hash,'');assert.equal(p.calls.some(r=>r.operation==='PUNCH'),false);
});
test('a scan received during a pending saved punch waits for lookup then verifies once without punching',async()=>{
 const p=await page({projectionPending:true});await p.punch();
 p.location.hash='#t=CARD01&e='+'5'.repeat(32)+'&c='+'6'.repeat(16);p.events.get('hashchange')();await settle();
 assert.equal(p.calls.filter(r=>r.operation==='CLAIM').length,1);await p.click('lookup');await settle();
 assert.equal(p.calls.filter(r=>r.operation==='CLAIM').length,2);assert.equal(p.calls.filter(r=>r.operation==='PUNCH').length,1);
});
test('an invalid automatic grant cannot display verified state or enable a punch',async()=>{
 const p=await page({claimInvalid:true});assert.equal(p.buttons.every(b=>b.disabled),true);assert.match(p.nodes.get('status').textContent,/回覆仍待確認/);assert.equal(p.calls.some(r=>r.operation==='PUNCH'),false);
});

test('the old formal client can still verify a scan and save against the candidate response',async()=>{
 const p=await page({legacyClient:true});assert.equal(p.calls[0].operation,'PROFILE');await p.click('scan');await p.punch();
 assert.match(p.nodes.get('status').textContent,/已保存打卡/);assert.equal(p.calls.filter(r=>r.operation==='PUNCH').length,1);
});
test('a new client against an old backend fails closed instead of enabling an unverified punch',async()=>{
 const p=await page({legacyBackend:true});assert.equal(p.buttons.every(b=>b.disabled),true);assert.equal(p.calls.some(r=>r.operation==='PUNCH'),false);assert.match(p.nodes.get('status').textContent,/回覆仍待確認/);
});
