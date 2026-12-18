'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const root=path.join(__dirname,'..'),uid='0432223A9B2390',metaKey='23'.repeat(16),readKey='51'.repeat(16),deviceKey='d4'.repeat(32),adminKey='a3'.repeat(32),deviceId='fixture_phone_00000001';
const hmac=(key,value)=>crypto.createHmac('sha256',Buffer.from(key,'hex')).update(value).digest('hex');
const sha=value=>crypto.createHash('sha256').update(value).digest('hex');
function harness() {
 let epoch=Date.parse('2026-12-17T00:30:00Z'),index=0,locked=false,loseWrite=false,gpsDistance=2;
 const clocks=[],events=[];let originalReads=0,policyReads=0;
 const employee={employeeId:'CANDIDATE_A',company:'A',active:true,name:'隔離甲',allowedCodes:['A1'],shiftEligible:false};
 const config={environment:'STAFF_NFC_CANDIDATE',adminId:'CANDIDATE_ADMIN_0001',adminKey,pilotEmployeeIds:['CANDIDATE_A'],employees:{CANDIDATE_A:employee},sites:[{code:'A1',name:'新莊 A',company:'A'},{code:'B1',name:'新莊 B',company:'B'}],tags:{CARD01:{enabled:true,profile:'PICC_ENCRYPTED_EMPTY_MAC',uid,metaKey,readKey,siteCodes:['A1','B1']}}};
 const sandbox=vm.createContext({sjcl:{cipher:{},exception:{invalid:Error}},module:{exports:{}},staffCompanyCompatible_:(a,b)=>a.company===b.company,
  V2StaffTables:{nearest:()=>({code:'A1',name:'新莊 A',distance:gpsDistance,radius:50})},V2StaffAccess:{compile:()=>({staff:sub=>sub==='U'+'1'.repeat(32)?employee:null})},V2StaffCore:{months:()=>['2026-12','2026-11','2026-10']}});
 for(const name of ['protocol.js','server/vendor/aes.js','server/crypto.js','server/clock-policy.js','integration/shared-sites.js','integration/record-evidence.js','integration/shared-store.js','integration/unified-service.js','integration/clock-compat.fixture.cjs'])vm.runInContext(fs.readFileSync(path.join(root,name),'utf8'),sandbox);
 const clone=x=>JSON.parse(JSON.stringify(x));
 const tx={originals:()=>{originalReads++;return clone(clocks);},list:()=>{policyReads++;return clone(clocks);},sequenceList:(e,rows)=>rows,hasClockInRequest:()=>false,create(row){assert.equal(locked,true);clocks.push(clone(row));if(loseWrite){loseWrite=false;throw Error('READBACK_LOST');}}};
 const normalStore={transaction(fn){assert.equal(locked,false);locked=true;try{return fn(tx);}finally{locked=false;}},read:fn=>fn(tx)};
 const journal={read:()=>clone(events),append(event){assert.equal(locked,true);events.push(clone(event));}};
 const store=sandbox.NfcSharedStore.create({normalStore,journal,companyCompatible:(a,b)=>a.company===b.company});
 const nfc=sandbox.NfcUnifiedService.create({store,config,now:()=>epoch,crypto:{hmac,sha256:sha,equal:sandbox.NfcCrypto.equal}});
 function now(){const local=new Date(epoch+8*3600000).toISOString();return {epochMs:epoch,date:local.slice(0,10),time:local.slice(11,19),utc:new Date(epoch).toISOString()};}
 const gps=sandbox.V2StaffClock.create({normalStore,clock:{now},verifyLine:token=>{if(token!=='fixture-token')throw Error('AUTH');return {source:'VERIFIED_LINE_ID_TOKEN',sub:'U'+'1'.repeat(32)};},loadTables:()=>({bindings:{},sites:[]}),flags:{GPS_CLOCK:true,GPS_STATUS:true,MY_CLOCKS:true,CLOCK_POLICY:true}});
 function call(operation,args={},options={}) {const admin=['ISSUE','DEVICES','REVOKE'].includes(operation);const request={v:1,operation,args,deviceId:admin?config.adminId:deviceId,requestId:options.id||'V2_NFC_'+String(++index).padStart(32,'0'),issuedAt:epoch};request.signature=hmac(admin?adminKey:deviceKey,sandbox.NfcUnifiedService.canonical(request));return nfc.handle(request);}
 function enroll(){const code='e1'.repeat(32);assert.equal(call('ISSUE',{employeeId:employee.employeeId,codeHash:sha(code)}).ok,true);assert.equal(call('ENROLL',{code,keyHex:deviceKey}).ok,true);}
 function proof(counter){const count=Buffer.alloc(3);count.writeUIntLE(counter,0,3);const plain=Buffer.concat([Buffer.from('c7'+uid,'hex'),count,Buffer.alloc(5)]);const cipher=crypto.createCipheriv('aes-128-cbc',Buffer.from(metaKey,'hex'),Buffer.alloc(16));cipher.setAutoPadding(false);const e=Buffer.concat([cipher.update(plain),cipher.final()]).toString('hex');const k=sandbox.NfcCrypto.cmac([...Buffer.from(readKey,'hex')],[...Buffer.concat([Buffer.from('3cc300010080'+uid,'hex'),count])]);const c=sandbox.NfcCrypto.hex(sandbox.NfcCrypto.cmac(k,[]).filter((_,i)=>i%2===1));return {tagId:'CARD01',e,c};}
 function claim(counter){const reply=call('CLAIM',proof(counter));assert.equal(reply.ok,true,reply.code);return reply.result.grantId;}
 function punch(type,grantId,id){return call('PUNCH',{type,grantId,expectedDate:now().date},{id});}
 function gpsClock(type,id){return gps.handle({operation:'GPS_CLOCK',credential:'fixture-token',args:{type,requestId:id||'V2_GPS_'+String(++index).padStart(16,'0'),capturedAt:epoch,lat:0,lng:0,accuracy:1,expectedDate:now().date}});}
 return {stats:()=>({originalReads,policyReads}),call,enroll,claim,punch,gpsClock,gps,clocks,events,store,employee,config,sandbox,proof,advance:ms=>epoch+=ms,loseWrite:()=>loseWrite=true,setDistance:value=>gpsDistance=value};
}
test('GPS clock-in and physical-crypto NFC clock-out share the original clock sequence and one ledger',()=>{
 const h=harness();h.enroll();assert.equal(h.gpsClock('上班').ok,true);h.advance(60000);const grant=h.claim(1);
 assert.equal(h.call('PROFILE').result.allowed.includes('下班'),true);const result=h.punch('下班',grant);assert.equal(result.ok,true,result.code);
 assert.deepEqual(h.clocks.map(r=>r.source),['GPS','NFC']);assert.equal(h.clocks[1].distanceMeters,null);assert.equal(h.events.some(e=>e.kind==='PUNCH'),false);
 assert.equal(h.gps.handle({operation:'CLOCK_POLICY',credential:'fixture-token'}).allowedClockTypes.length,0);
 assert.equal(h.gps.handle({operation:'MY_CLOCKS',credential:'fixture-token',args:{month:'2026-12'}}).days[0].clockOut,'08:31:00');
});
test('NFC clock-in can be followed by GPS clock-out with GPS radius still enforced',()=>{
 const h=harness();h.enroll();assert.equal(h.punch('上班',h.claim(1)).ok,true);h.advance(60000);h.setDistance(51);
 assert.equal(h.gpsClock('下班').code,'OUT_OF_RANGE');assert.equal(h.clocks.length,1);h.setDistance(2);assert.equal(h.gpsClock('下班').ok,true);
 assert.deepEqual(h.clocks.map(r=>r.source),['NFC','GPS']);
});
test('one durable clock append consumes the NFC grant even when its reply is lost',()=>{
 const h=harness();h.enroll();const grant=h.claim(1),id='V2_NFC_'+'a'.repeat(32);h.loseWrite();
 assert.equal(h.punch('上班',grant,id).code,'RESULT_UNKNOWN');assert.equal(h.clocks.length,1);
 const lookup=h.call('LOOKUP',{requestId:id});assert.equal(lookup.ok,true);assert.equal(lookup.result.eventKind,'PUNCH');
 assert.equal(h.punch('上班',grant,id).duplicate,true);assert.equal(h.clocks.length,1);
 assert.equal(h.punch('上班',grant).code,'SCAN_REQUIRED');assert.equal(h.call('CLAIM',h.proof(1)).code,'TAG_REPLAY');
});
test('NFC signed requests cannot submit GPS or a company chosen by the browser',()=>{
 const h=harness();h.enroll();const grantId=h.claim(1);
 for(const extra of [{lat:0,lng:0},{company:'B'},{siteCode:'B1'}])assert.equal(h.call('PUNCH',{grantId,type:'上班',expectedDate:'2026-12-17',...extra}).code,'INVALID_INPUT');
 assert.equal(h.punch('上班',grantId).result.company,'A');
});
test('pilot scope, disabled employees and company changes revoke effective access',()=>{
 const h=harness();h.enroll();h.employee.active=false;assert.equal(h.call('PROFILE').code,'EMPLOYEE_DISABLED');
 h.employee.active=true;h.employee.company='B';assert.equal(h.call('PROFILE').code,'AUTH_REQUIRED');
 h.employee.company='A';h.config.pilotEmployeeIds=[];assert.equal(h.call('PROFILE').code,'EMPLOYEE_DISABLED');
});
test('shared NFC store refuses unlocked access and malformed stored NFC evidence',()=>{
 const h=harness();assert.throws(()=>h.store.append({kind:'CLAIM'}),/LOCK_REQUIRED/);
 h.clocks.push({source:'NFC',requestId:'forged'});assert.equal(h.call('PROFILE').code,'RESULT_UNKNOWN');
});
test('cutover replay floor keeps old test responses unusable in a fresh formal journal',()=>{
 const h=harness();h.enroll();h.config.tags.CARD01.replayFloor=10;
 assert.equal(h.call('CLAIM',h.proof(10)).code,'TAG_REPLAY');
 assert.equal(h.call('CLAIM',h.proof(9)).code,'TAG_REPLAY');
 assert.equal(h.call('CLAIM',h.proof(11)).ok,true);
 assert.equal(h.call('PROFILE').result.company,'A');
});

test('identity reads no attendance, exposes no enabled punch and respects live revocation',()=>{
 const h=harness();h.enroll();const before=h.stats(),rows=h.clocks.length,events=h.events.length;
 const identity=h.call('IDENTITY');assert.equal(identity.ok,true);assert.equal(identity.result.name,'隔離甲');
 assert.equal(identity.result.allowed.length,0);assert.equal(identity.result.needsPolicy,true);assert.deepEqual(h.stats(),before);
 assert.equal(h.clocks.length,rows);assert.equal(h.events.length,events);
 assert.equal(h.call('REVOKE',{deviceId}).ok,true);assert.equal(h.call('IDENTITY').code,'AUTH_REQUIRED');
});
test('claim returns current clock policy and recovers the same grant with a fresh policy on lookup',()=>{
 const h=harness();h.enroll();const claim=h.call('CLAIM',h.proof(1));assert.equal(claim.ok,true);
 assert.ok(claim.result.profile.allowed.includes('上班'));
 const lookup=h.call('LOOKUP',{requestId:h.events.find(e=>e.kind==='CLAIM').id});assert.equal(lookup.result.grantId,claim.result.grantId);
 assert.ok(lookup.result.profile.allowed.includes('上班'));assert.ok(h.stats().originalReads>0);assert.ok(h.stats().policyReads>0);
});
