'use strict';
// Uses only the existing ISOLATED_TEST project, TEST001 and private test journal.
// The frozen CARD01 property is not changed: temporary enabling is computed by
// nfcConfig_ only while an owner-authorized rehearsal window is still active.
function nfcRehearsalOwner_(){var email=Session.getActiveUser().getEmail();return !!email&&email===Session.getEffectiveUser().getEmail();}
function nfcOwnerRehearsalIssueCode(requestId){
  if(!nfcRehearsalOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  if(!/^[a-f0-9]{32}$/.test(requestId||''))return {ok:false,code:'INVALID_INPUT'};
  var props=PropertiesService.getScriptProperties();
  if(props.getProperty('NFC_MODE')!=='ISOLATED_TEST')return {ok:false,code:'TEST_MODE_REQUIRED'};
  var tags=JSON.parse(props.getProperty('NFC_TEST_TAGS')||'{}');
  if(!tags.CARD01||tags.CARD01.uid!=='0432223A9B2390'||tags.CARD01.enabled!==false)return {ok:false,code:'TEST_CARD_NOT_FROZEN'};
  var until=Date.now()+30*60000;props.setProperty('NFC_REHEARSAL_UNTIL',String(until));
  var result=nfcOwnerIssueCode(requestId);
  if(result.ok)result.result.rehearsalUntil=until;
  return result;
}
function nfcRehearsalOwnerPage_(){return HtmlService.createHtmlOutput(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>NFC 演練設定碼</title><style>
body{font:20px system-ui;background:#fff8df;color:#253a32;margin:0}main{max-width:640px;margin:auto;padding:24px}section{background:white;padding:22px;border-radius:16px}button,input{box-sizing:border-box;font:inherit;width:100%;padding:17px;border-radius:12px;margin:10px 0}button{border:0;background:#326654;color:white}input{border:1px solid #abbcaf}p{line-height:1.6}button:disabled{opacity:.5}</style></head><body><main><h1>NFC 演練設定碼</h1><p>只登記 NFC 測試員工，紀錄只進測試表，不會寫入正式出勤。請使用公司管理者 Google 帳號。</p><section>
<button id="issue">產生演練設定碼（啟用 30 分鐘）</button><p id="status" role="status">設定碼限用一次，有效 10 分鐘。</p><div id="panel" hidden><input id="code" type="password" readonly autocomplete="off"><button id="copy">複製演練設定碼</button></div><a href="https://line-punch.github.io/attendance-v2-batch-qa/nfc-independent/practice/" target="_top">回到 NFC 演練頁</a></section></main><script>
const el=id=>document.getElementById(id);let nonce=null;el('issue').onclick=()=>{el('issue').disabled=true;el('status').textContent='正在啟用測試並產生設定碼……';if(!nonce)nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');google.script.run.withSuccessHandler(reply=>{el('issue').disabled=false;if(!reply||!reply.ok){el('status').textContent=reply&&reply.code==='OWNER_REQUIRED'?'請用公司管理者 Google 帳號在 Safari 開啟。':'暫時無法產生，請稍後重試。';return;}nonce=null;el('code').value=reply.result.code;el('panel').hidden=false;el('status').textContent='演練設定碼已產生，10 分鐘內有效。請複製後回演練頁登記。';}).withFailureHandler(()=>{el('issue').disabled=false;el('status').textContent='連線中斷，請按同一按鈕重試。';}).nfcOwnerRehearsalIssueCode(nonce);};el('copy').onclick=async()=>{const field=el('code');let ok=false;try{await navigator.clipboard.writeText(field.value);ok=true;}catch(_){field.type='text';field.focus();field.select();try{ok=document.execCommand('copy');}catch(_){}field.type='password';}el('status').textContent=ok?'已複製演練設定碼，請回到演練頁貼上。':'請長按設定碼欄位，選擇複製。';};<\/script></body></html>`).addMetaTag('viewport','width=device-width,initial-scale=1');}
