'use strict';
const fs=require('fs'),path=require('path'),vm=require('vm');
const root=path.join(__dirname,'..'),proto=path.join(root,'integration/prototype-frontend-v5');
const read=name=>fs.readFileSync(path.join(proto,name),'utf8'),write=(name,text)=>fs.writeFileSync(path.join(__dirname,name),text);
for(const file of ['protocol.js','transport.js','style.css'])write(file,read(file));
write('auth.js',read('auth.js').replace('yc-nfc-independent-test','yc-nfc-rehearsal-v1'));
write('config.js',read('config.js'));
let html=read('index.html').replaceAll('20261217-4','20261218-practice1').replace('YC/YT NFC 備援打卡測試','YC/YT NFC 獨立演練').replace('NFC 備援打卡</h1>','NFC 打卡演練</h1>').replace('測試版 · 使用測試員工與測試紀錄','獨立演練 · 不會寫入正式出勤');
html=html.replace('  <script defer src="config.js','  <script defer src="../practice-route.js?v=20261218-practice1"></script>\n  <script defer src="config.js');
html=html.replace('    <p id="status"','    <section id="practiceGate"><h2>開始一次完整演練</h2><p>先開始演練，再登記測試身分。同一個 Safari 重新感應公司貼紙時，會在 20 分鐘內轉回這個測試頁。正式手機登記保留。</p><button id="startPractice">開始演練（20 分鐘）</button></section>\n    <section class="practice-actions"><p>測試姓名必須是「NFC測試員工」。按下班後會真的保存測試紀錄，正式出勤不受影響。上班與下班請跨過下一個分鐘，且每次重新感應。</p><button id="exitPractice">結束演練，回正式版</button></section>\n    <p id="status"');
html=html.replace(/    <details id="admin">[\s\S]*?<\/details>/,'    <section><h2>演練手機登記</h2><p>此處設定碼與正式手機設定碼不同。</p><a class="manager-link" target="_blank" rel="noopener" href="https://script.google.com/macros/s/AKfycbztDxFWL1ExboJcyLSW6mL9BD18Xu1rphAgPzZ1ZQCakXGUm6bylMNG2yCfqR2COQGuyA/exec?rehearsal=1">開啟演練發碼頁</a></section>');
write('index.html',html);
write('style.css',read('style.css')+'\nbody{background:#fff8df}.notice{background:#ffe39a;padding:14px;font-weight:bold}.practice-actions{border:2px solid #d7aa34}a.manager-link{display:block;background:#326654;color:white;padding:18px;border-radius:12px;text-align:center;text-decoration:none}#exitPractice{background:#675c42}\n');
let app=read('app.js');const start=app.indexOf("  $('generate').addEventListener"),end=app.indexOf('  try {\n    credential = await NfcAuth.load();',start);if(start<0||end<0)throw Error('PROTOTYPE_CHANGED');app=app.slice(0,start)+app.slice(end);
app=app.replace("  let adminCredential, enrollment;\n  let issuedCode;","  let enrollment;").replace("    $('ownerIssue').disabled = busy || !rpc;\n    $('useIssued').disabled = busy;\n",'');
app=app.replaceAll("'yc-nfc-pending'","'yc-nfc-rehearsal-pending'");
app=app.replace('(async function () {',`(async function () {
  document.getElementById('exitPractice').addEventListener('click',()=>{NfcRehearsal.clear();location.replace('../');});
  document.getElementById('startPractice').addEventListener('click',()=>{try{NfcRehearsal.start();location.reload();}catch(error){document.getElementById('status').textContent=error.message;}});
  const rehearsal=NfcRehearsal.active();
  if(!rehearsal){document.getElementById('status').textContent='請按「開始演練」，這次操作只進測試表。';return;}
  document.getElementById('practiceGate').hidden=true;
  setTimeout(()=>{NfcRehearsal.clear();location.replace('../');},Math.max(1,rehearsal.until-Date.now()));`);
app=app.replace("    const code = $('code').value.trim();","    const code = $('code').value.trim();\n    document.activeElement?.blur?.();");
app=app.replace("      show('已保存測試打卡", "      show('已保存測試打卡");
new vm.Script(app);write('app.js',app);
