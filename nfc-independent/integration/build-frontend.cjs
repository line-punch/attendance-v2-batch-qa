'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.join(__dirname,'..');
function build(target,endpoint=''){
 if(endpoint&&!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint))throw Error('ENDPOINT_INVALID');
 fs.mkdirSync(target,{recursive:true});
 const read=name=>fs.readFileSync(path.join(root,'integration/prototype-frontend-v5',name),'utf8');
 const write=(name,text)=>fs.writeFileSync(path.join(target,name),text);
 for(const file of ['protocol.js','transport.js'])write(file,read(file).replaceAll('測試服務尚未設定。','NFC 備援尚未開放，請洽管理者。'));
 write('auth.js',read('auth.js').replace('yc-nfc-independent-test','yc-nfc-staff-v1'));
 write('config.js',"'use strict';\nwindow.NFC_TEST_ENDPOINT="+JSON.stringify(endpoint)+";\nwindow.NFC_OWNER_URL="+JSON.stringify(endpoint?endpoint+'?nfcSetup=1':'')+";\n");
 let html=read('index.html').replaceAll('20261217-4','20261217-formal1').replace('YC/YT NFC 備援打卡測試','YC/YT NFC 備援打卡').replace('測試版 · 使用測試員工與測試紀錄','正式試用 · 與原出勤紀錄共用').replace('<h2 id="name"></h2><p id="date"></p>','<h2 id="name"></h2><p id="company"></p><p id="date"></p>');
 html=html.replace(/    <details id="admin">[\s\S]*?<\/details>/,'    <section><h2>管理者</h2><a id="ownerLink" class="manager-link" target="_blank" rel="noopener">開啟管理者發碼頁</a></section>');
 html=html.replace('  <script defer src="config.js','  <script defer src="practice-route.js?v=20261218-practice1"></script>\n  <script defer src="config.js');
 write('practice-route.js',fs.readFileSync(path.join(root,'practice-route.js'),'utf8'));
 html=html.replace('app.js?v=20261217-formal1','app.js?v=20261218-speed-candidate1');
 write('index.html',html);
 write('style.css',read('style.css')+'\na.manager-link{display:block;background:#326654;color:white;border-radius:12px;padding:18px;text-align:center;text-decoration:none;font-size:20px;}\n');
 let app=read('app.js').replace('(async function () {','(async function () {\n  if(window.NFC_REHEARSAL_REDIRECTING===true)return;');
 const start=app.indexOf("  $('generate').addEventListener"),end=app.indexOf('  try {\n    credential = await NfcAuth.load();',start);
 if(start<0||end<0)throw Error('FRONTEND_CONTRACT_CHANGED');
 app=app.slice(0,start)+"  $('ownerLink').href = window.NFC_OWNER_URL || '#';\n"+app.slice(end);
 app=app.replace('  let adminCredential, enrollment;\n  let issuedCode;','  let enrollment;');
 app=app.replace("    $('ownerIssue').disabled = busy || !rpc;\n    $('useIssued').disabled = busy;\n",'');
 app=app.replace("  function show(message) { $('status').textContent = message; }","  function show(message) { $('status').textContent = message; $('status').scrollIntoView?.({behavior:'smooth',block:'nearest'}); }");
 app=app.replace("    $('name').textContent = profile.name;","    $('name').textContent = profile.name;\n    $('company').textContent = profile.company;");
 app=app.replaceAll("'yc-nfc-pending'","'yc-nfc-staff-pending'");
 app=app.replaceAll('NfcAuth.random(16)',"'V2_NFC_' + NfcAuth.random(16)");
 app=app.replace("    const code = $('code').value.trim();","    const code = $('code').value.trim();\n    document.activeElement?.blur?.();");
 app=app.replace("      profile = null;\n      show(errorMessage(result));","      if (['AUTH_REQUIRED','EMPLOYEE_DISABLED'].includes(result.code)) profile = null;\n      show(errorMessage(result));");
 app=app.replace("    SERVICE_UNAVAILABLE:","    FEATURE_DISABLED: 'NFC 備援尚未開放，請洽管理者。',\n    SITE_ASSIGNMENT_REQUIRED: '這張卡的公司地點設定待管理者確認。',\n    SERVICE_UNAVAILABLE:");
 const before="    pending = null; grant = null; proof = null; remember();\n    await refresh();\n    show('已保存測試打卡\\n' + result.date + ' ' + result.time + '　' + (result.type === '返回' ? '中途返回' : result.type));\n    $('lookup').textContent = '查核原本那一筆';";
 const after="    grant = null; proof = null;\n    if (result.exportProjection !== 'PENDING') pending = null;\n    remember();\n    await refresh();\n    const note = result.exportProjection === 'PENDING' ? '\\n打卡已保存，雲端出勤表顯示待更新。請按下方按鈕查核原單。' : '';\n    show('已保存打卡\\n' + result.date + ' ' + result.time + '　' + (result.type === '返回' ? '中途返回' : result.type) + note);\n    $('lookup').textContent = result.exportProjection === 'PENDING' ? '查核原單並更新出勤表' : '查核原本那一筆';";
 if(!app.includes(before))throw Error('SUCCESS_HANDLER_CONTRACT_CHANGED');app=app.replace(before,after);
 app=app.replaceAll('這支手機的測試登記','這支手機的登記');
 // Show only the durable, validated receipt immediately. Keep the UI busy
 // until the subsequent profile refresh completes, so scans queue safely.
 app=app.replace("    await refresh();\n    const note = result.exportProjection", "    const note = result.exportProjection");
 app=app.replace("    $('lookup').textContent = result.exportProjection === 'PENDING' ? '查核原單並更新出勤表' : '查核原本那一筆';", "    $('lookup').textContent = result.exportProjection === 'PENDING' ? '查核原單並更新出勤表' : '查核原本那一筆';\n    const savedMessage = $('status').textContent;\n    try {if (!(await refresh())) show(savedMessage + '\\n狀態尚未更新，請重新感應後確認。');}\n    catch (_) {show(savedMessage + '\\n狀態尚未更新，請重新感應後確認。');}");
 app=app.replace('  try {\n    credential = await NfcAuth.load();', '  try {\n    rpc = NfcTransport(window.NFC_TEST_ENDPOINT);\n    credential = await NfcAuth.load();');
 app=app.replace("    rpc = NfcTransport(window.NFC_TEST_ENDPOINT);\n    if (credential", "    if (credential");
 new vm.Script(app);write('app.js',app);
}
module.exports={build};
if(require.main===module){const [target=path.join(__dirname,'frontend-candidate'),endpoint='']=process.argv.slice(2);build(target,endpoint);console.log(JSON.stringify({output:path.resolve(target),formalEndpointConfigured:!!endpoint,buildOnly:true}));}
