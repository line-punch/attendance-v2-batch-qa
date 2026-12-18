'use strict';
// Run against a verified PRIVATE formal source file. Generated full sources
// contain existing private configuration/records and must not be published.
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),crypto=require('node:crypto');
const {patchCompatibility}=require('./compatibility-patch.cjs');
function build(source,{readerOnly=false}={}) {
 let output=require('./performance-patch.cjs').patch(patchCompatibility(source));
 const root=path.join(__dirname,'..');
 if(readerOnly){output+='\n'+fs.readFileSync(path.join(__dirname,'record-evidence.js'),'utf8');new vm.Script(output);return output;}
 const original="function doGet(){return ContentService.createTextOutput('YC/YT員工系統｜三功能服務；請從 LINE 員工入口使用。');}";
 if(output.split(original).length-1!==1)throw Error('ENDPOINT_CONTRACT_CHANGED');
 output=output.replace(original,"function doGet(e){if(e&&e.parameter&&e.parameter.nfcSetup==='1')return staffNfcOwnerPage_();if(e&&e.parameter&&/^[a-f0-9]{48}$/.test(e.parameter.channel||''))return staffNfcBridge_(e);return ContentService.createTextOutput('YC/YT員工系統｜三功能服務；請從 LINE 員工入口使用。');}");
 const modules=['protocol.js','server/vendor/aes.js','server/crypto.js','server/clock-policy.js','integration/shared-sites.js','integration/record-evidence.js','integration/shared-store.js','integration/unified-service.js','integration/projection.js','integration/owner-page.js','integration/gas-adapter.js'];
 output+='\nvar sjcl={cipher:{},exception:{invalid:function(message){this.message=message;}}};\n'+modules.map(file=>fs.readFileSync(path.join(root,file),'utf8')).join('\n');
 new vm.Script(output);
 return output;
}
module.exports={build};
if(require.main===module){
 const [input,target,mode]=process.argv.slice(2);if(!input||!target)throw Error('Usage: node build-candidate.cjs PRIVATE_BASELINE PRIVATE_OUTPUT [reader-only]');
 const source=fs.readFileSync(input,'utf8');const digest=crypto.createHash('sha256').update(source.trim()).digest('hex');
 if(mode==='reader-only'&&!['aa24c65835692e2272427264de818ffc004a20b2042e05708908e8bc18bc925e','4a40a10934c034046a7b50214ec53c99322a8fb0aa68a98631ad817f3bcfeba5'].includes(digest))throw Error('READER_BASELINE_HASH_CHANGED');
 if(mode!=='reader-only'&&digest!=='db48dd92be72daea34de5ef49904326adf7508783596e5ba903f9e2a43aa8bd2')throw Error('FORMAL_BASELINE_HASH_CHANGED');
 fs.writeFileSync(target,build(source,{readerOnly:mode==='reader-only'}));console.log(JSON.stringify({baselineSHA256:digest,output:path.resolve(target),readerOnly:mode==='reader-only',activation:'OFF until private flags and reader readiness are set'}));
}
