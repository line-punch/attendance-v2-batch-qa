'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'../diagnostics');
async function check({credential,reply={ok:false,code:'AUTH_REQUIRED'},networkError=false}={}){
 const elements=Object.fromEntries(['check','result','status'].map(id=>[id,{disabled:false,textContent:'',addEventListener(_,fn){this.click=fn;}}]));
 const calls=[];
 const context=vm.createContext({window:{NFC_TEST_ENDPOINT:'formal'},document:{getElementById:id=>elements[id]},NfcAuth:{load:async()=>credential,signed:async(_identity,operation,args)=>({operation,args})},NfcTransport:()=>async request=>{calls.push(request);if(networkError)throw Error('private-error-never-display');return reply;}});
 vm.runInContext(fs.readFileSync(path.join(root,'check.js'),'utf8'),context);
 assert.equal(calls.length,0,'no requests before explicit check');
 await elements.check.click();
 return {elements,calls};
}
const credential={deviceId:'fixture_device_0123456789abcdef',key:{type:'secret',algorithm:{name:'HMAC',hash:{name:'SHA-256'}},usages:['sign'],extractable:false}};
test('diagnostic reads existing identity and calls only PROFILE without exposing the full identifier',async()=>{
 const p=await check({credential,reply:{ok:true,result:{name:'隔離甲',company:'隔離公司'}}});
 assert.deepEqual(JSON.parse(JSON.stringify(p.calls)),[{operation:'PROFILE',args:{}}]);
 assert.match(p.elements.result.textContent,/89abcdef/);assert.doesNotMatch(p.elements.result.textContent,new RegExp(credential.deviceId));
 assert.match(p.elements.status.textContent,/正常使用/);assert.match(p.elements.result.textContent,/隔離甲/);
});
test('missing or invalid local registration never calls the backend or writes a replacement',async()=>{
 for(const value of [null,{...credential,key:null}]){const p=await check({credential:value});assert.equal(p.calls.length,0);assert.equal(p.elements.check.disabled,false);}
});
test('rejected identity and transient errors remain distinct and never echo private error details',async()=>{
 const denied=await check({credential});assert.match(denied.elements.result.textContent,/AUTH_REQUIRED/);assert.match(denied.elements.status.textContent,/先不要重登/);
 const network=await check({credential,networkError:true});assert.doesNotMatch(network.elements.status.textContent,/private-error/);assert.equal(network.elements.check.disabled,false);
});
test('diagnostic has a same-origin read-only entry without a registration or punch control',()=>{
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8'),js=fs.readFileSync(path.join(root,'check.js'),'utf8');
 assert.match(html,/只查身分，不會打卡/);assert.doesNotMatch(html,/<input|id="register"|data-type=/);assert.doesNotMatch(js,/NfcAuth\.(save|importKey)|['"](?:ENROLL|PUNCH|CLAIM|REVOKE|ISSUE)['"]/);
});
