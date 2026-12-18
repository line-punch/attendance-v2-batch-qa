'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto'),vm=require('vm');
const {patchCompatibility}=require('./compatibility-patch.cjs');
const [baseline,target]=process.argv.slice(2);if(!baseline||!target)throw Error('Usage: node build-cloud-smoke.cjs PRIVATE_BASELINE OUTPUT');
const original=fs.readFileSync(baseline,'utf8');
if(crypto.createHash('sha256').update(original.trim()).digest('hex')!=='db48dd92be72daea34de5ef49904326adf7508783596e5ba903f9e2a43aa8bd2')throw Error('BASELINE_CHANGED');
const source=require('./performance-patch.cjs').patch(patchCompatibility(original)),root=path.join(__dirname,'..');
const pure=source.slice(source.indexOf('var V2StaffUnifiedViews='),source.indexOf('/** Separate staff release.'));
function extract(name){const start=source.indexOf('function '+name+'(');if(start<0)throw Error('FUNCTION_MISSING:'+name);const rest=source.slice(start);const match=/\n(?:function|var) /g;match.lastIndex=1;const next=match.exec(rest);if(!next)throw Error('FUNCTION_END_MISSING:'+name);return rest.slice(0,next.index);}
const functions=['staffCompanyCompatible_','staffBook_','staffSheet_','staffTables_','staffLock_','staffCanWrite_','staffCheckRow_','staffNormal_','staffLegacyClocks_','staffClockViewRowsEqual_','staffProjectBaseViews_','staffProjectionNormalizers_','staffProjectSavedClock_','staffSelectedRows_','staffClockScopedNormalRows_','staffDayMatches_','staffLegacyClocksDay_'];
const modules=['protocol.js','server/vendor/aes.js','server/crypto.js','server/clock-policy.js','integration/shared-sites.js','integration/record-evidence.js','integration/shared-store.js','integration/unified-service.js','integration/projection.js','integration/owner-page.js','integration/gas-adapter.js'];
let code=`function nfcFormalCandidateSmokeOwner(){
var active=Session.getActiveUser().getEmail();if(!active||active!==Session.getEffectiveUser().getEmail())throw Error('OWNER_REQUIRED');
var outerSmokeProperties=PropertiesService.getScriptProperties(),previous=outerSmokeProperties.getProperty('NFC_FORMAL_SMOKE_RESULT');if(previous){console.log(previous);return;}
var smokeEpoch=Date.now();function advanceSmokeTime(ms){smokeEpoch+=ms;}var NativeDate=Date;
function SmokeDate(...args){return args.length?new NativeDate(...args):new NativeDate(smokeEpoch);}SmokeDate.now=function(){return smokeEpoch;};SmokeDate.parse=NativeDate.parse;SmokeDate.UTC=NativeDate.UTC;SmokeDate.prototype=NativeDate.prototype;
var result=(function(Date){\n`;
code+=pure+'\n'+functions.map(extract).join('\n')+'\nvar PropertiesService={getScriptProperties:function(){return smokeProps;}};\nvar sjcl={cipher:{},exception:{invalid:function(message){this.message=message;}}};\n';
code+=modules.map(file=>{let source=fs.readFileSync(path.join(root,file),'utf8');if(file==='integration/gas-adapter.js')source=source.replaceAll("catch(_){return {ok:false,code:'SERVICE_UNAVAILABLE'};}","catch(error){console.log('CLOUD_SMOKE_ADAPTER '+String(error.message));return {ok:false,code:'SERVICE_UNAVAILABLE'};}");if(file==='integration/unified-service.js')source=source.replace("catch (error) {","catch (error) {if(!error.code)console.log('CLOUD_SMOKE_SERVICE '+String(error.message));");return source;}).join('\n')+'\n'+fs.readFileSync(path.join(__dirname,'cloud-smoke-harness.js'),'utf8');
code+='\nreturn runNfcFormalCloudSmoke_();})(SmokeDate);\nouterSmokeProperties.setProperty("NFC_FORMAL_SMOKE_RESULT",JSON.stringify(result));console.log(JSON.stringify(result));\n}\n';
new vm.Script(code);
// Full production source and its employee-specific audited constants are never
// published. The smoke uses only the generic modules/functions above.
if(code.includes('var STAFF_COMPANY_ORIGINALS_='))throw Error('PRIVATE_BASELINE_MUST_NOT_BE_PUBLISHED');
const prefix=fs.readFileSync(path.join(root,'NfcIndependentTest.gs'),'utf8');
fs.writeFileSync(target,prefix+'\n'+code);console.log(JSON.stringify({output:path.resolve(target),bytes:Buffer.byteLength(prefix+code),privateEmployeeDataIncluded:false,ownerOnly:true}));
