'use strict';
function staffNfcOwnerPage_() {
  return HtmlService.createHtmlOutput(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>NFC 手機登記</title>
<style>body{margin:0;background:#eef3f4;color:#213432;font:20px system-ui}main{max-width:660px;margin:auto;padding:22px}h1{font-size:28px}section{background:white;border-radius:16px;margin:18px 0;padding:20px}button,select,input{box-sizing:border-box;width:100%;font:inherit;border-radius:10px;padding:14px;margin:8px 0}button{background:#326654;color:white;border:0}button:disabled{opacity:.5}input,select{border:1px solid #bccaca}p{line-height:1.6;white-space:pre-line}</style></head><body><main>
<h1>NFC 手機登記</h1><section><p>請用公司管理者 Google 帳號開啟。確認員工本人後，再提供一次性手機設定碼。</p>
<p id="status" role="status">正在確認管理者……</p><div id="actions" hidden><label for="employee">登記員工</label><select id="employee"></select><button id="issue">產生手機設定碼</button>
<div id="codePanel" hidden><input id="code" type="password" readonly autocomplete="off"><button id="copy">複製手機設定碼</button><p>請在 10 分鐘內貼到 NFC 打卡頁，按「完成登記」。設定碼只能使用一次。</p></div>
<button id="devices">管理已登記手機</button><div id="deviceList"></div></div></section></main><script>
const el=id=>document.getElementById(id);let people=[],nonce=null,forEmployee=null;
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
const show=text=>el('status').textContent=text;
function error(reply){return reply&&reply.code==='OWNER_REQUIRED'?'請在 Safari 登入公司管理者 Google 帳號後，重開此頁。':reply&&reply.code==='FEATURE_DISABLED'?'NFC 正式試用尚未開放。':'服務暫時無法確認，請稍後重試。';}
google.script.run.withSuccessHandler(reply=>{if(!reply||!reply.ok){show(error(reply));return;}people=reply.result.employees;
for(const person of people){const option=document.createElement('option');option.value=person.employeeId;option.textContent=person.name+'（'+person.company+'）';el('employee').append(option);}
el('actions').hidden=false;el('issue').disabled=!reply.result.enabled;show(reply.result.enabled?'請選擇員工，產生手機設定碼。':'NFC 正式試用尚未開放。');
}).withFailureHandler(()=>show('目前無法連線，請重新開啟。')).nfcOwnerRoster();
el('issue').onclick=()=>{const id=el('employee').value;if(!id)return;if(!nonce||forEmployee!==id){nonce=random();forEmployee=id;}
el('issue').disabled=true;el('employee').disabled=true;el('codePanel').hidden=true;el('code').value='';show('正在產生手機設定碼……');
google.script.run.withSuccessHandler(reply=>{el('issue').disabled=false;el('employee').disabled=false;if(!reply||!reply.ok){show(error(reply));return;}nonce=null;el('code').value=reply.result.code;el('codePanel').hidden=false;show('設定碼已產生。請按「複製手機設定碼」。');
}).withFailureHandler(()=>{el('issue').disabled=false;el('employee').disabled=false;show('連線中斷，請按同一按鈕重試。');}).nfcOwnerIssueCode(id,nonce);};
el('copy').onclick=async()=>{const field=el('code');let ok=false;try{await navigator.clipboard.writeText(field.value);ok=true;}catch(_){field.type='text';field.focus();field.select();try{ok=document.execCommand('copy');}catch(_){}field.type='password';}show(ok?'手機設定碼已複製，請回到 NFC 打卡頁貼上。':'無法自動複製，請長按設定碼欄位選擇複製。');};
el('devices').onclick=()=>{el('devices').disabled=true;google.script.run.withSuccessHandler(reply=>{el('devices').disabled=false;if(!reply||!reply.ok){show(error(reply));return;}el('deviceList').replaceChildren();for(const device of reply.result){const item=document.createElement('p'),person=people.find(p=>p.employeeId===device.employeeId);item.textContent=(person?person.name:device.employeeId)+' · '+(device.active?'啟用':'停用')+'\\n'+device.deviceId;const button=document.createElement('button');button.textContent='撤銷這支手機';button.disabled=!device.active;button.onclick=()=>{button.disabled=true;google.script.run.withSuccessHandler(result=>{if(result&&result.ok)show('手機憑證已撤銷。');else{button.disabled=false;show(error(result));}}).withFailureHandler(()=>{button.disabled=false;show('連線中斷，請重新查詢手機狀態。');}).nfcOwnerRevoke(device.deviceId);};item.append(button);el('deviceList').append(item);}}).withFailureHandler(()=>{el('devices').disabled=false;show('目前無法連線。');}).nfcOwnerDevices();};
<\/script></body></html>`).addMetaTag('viewport','width=device-width,initial-scale=1');
}
