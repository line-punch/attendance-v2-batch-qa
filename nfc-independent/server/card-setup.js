'use strict';
// Private owner-only personalization for the first physical isolated-test card.
// Key material is persisted before it is displayed and is never put in URLs,
// frontend assets, logs or the attendance journal. Reopening never rotates keys.
function nfcOwnerCard01() {
  var active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) return {ok: false, code: 'OWNER_REQUIRED'};
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return {ok: false, code: 'BUSY'};
  try {
    var config = nfcConfig_(), props = PropertiesService.getScriptProperties();
    if (!/^[a-f0-9]{64}$/.test(config.adminKey || '')) throw Error('ADMIN_KEY_REQUIRED');
    var property = 'NFC_CARD_SETUP_CARD01', saved = props.getProperty(property);
    var record = saved ? JSON.parse(saved) : null;
    if (!record) {
      var nonce = Utilities.getUuid();
      var keys = {};
      [0, 1, 2].forEach(function (slot) {
        var domain = 'nfc-card-personalization-v1|CARD01|0432223A9B2390|' + slot + '|' + nonce;
        keys[slot] = NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(domain).getBytes(), NfcCrypto.bytes(config.adminKey, 32))).slice(0, 32).toUpperCase();
      });
      record = {v: 1, tagId: 'CARD01', uid: '0432223A9B2390', keys: keys, createdAt: new Date().toISOString()};
      // Separate write permits recovery after an interrupted configuration write.
      props.setProperty(property, JSON.stringify(record));
    }
    if (record.v !== 1 || record.tagId !== 'CARD01' || record.uid !== '0432223A9B2390' || !record.keys ||
        ![0, 1, 2].every(function (slot) {return /^[A-F0-9]{32}$/.test(record.keys[slot] || '');}) ||
        new Set([record.keys[0], record.keys[1], record.keys[2]]).size !== 3) throw Error('TAG_SETUP_INVALID');
    var tag = {enabled: true, profile: 'PICC_ENCRYPTED_EMPTY_MAC', uid: record.uid,
      metaKey: record.keys[2], readKey: record.keys[1], siteId: 'TEST_SITE', siteName: '第一張實體測試卡'};
    var tags = JSON.parse(props.getProperty('NFC_TEST_TAGS') || '{}');
    if (tags.CARD01 && NfcProtocol.stable(tags.CARD01) !== NfcProtocol.stable(tag)) throw Error('TAG_CONFIG_CONFLICT');
    tags.CARD01 = tag;
    props.setProperty('NFC_TEST_TAGS', JSON.stringify(tags));
    if (props.getProperty(property) !== JSON.stringify(record) || props.getProperty('NFC_TEST_TAGS') !== JSON.stringify(tags)) throw Error('TAG_SETUP_NOT_SAVED');
    var base = 'https://line-punch.github.io/attendance-v2-batch-qa/nfc-independent/';
    return {ok: true, result: {tagId: record.tagId, uid: record.uid, keys: record.keys, baseUrl: base,
      template: base + '#t=CARD01&e={picc}&c={cmac}', cmacKeyNumber: 1, piccKeyNumber: 2, environment: config.environment}};
  } catch (_) {return {ok: false, code: 'TAG_SETUP_UNAVAILABLE'};}
  finally {lock.releaseLock();}
}

function nfcCardSetupPage_() {
  // The public shell contains no key material. Only a signed-in project owner
  // receives the private response, through google.script.run (no messaging API).
  return HtmlService.createHtmlOutput(`<!doctype html><html lang="zh-Hant"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>NFC 第一張卡設定</title>
<style>body{font:20px system-ui;margin:0;background:#eef3f4;color:#213432}main{max-width:660px;margin:auto;padding:22px}h1{font-size:28px}section{background:white;padding:20px;border-radius:16px;margin:18px 0}button{font:inherit;background:#326654;color:white;border:0;border-radius:10px;padding:15px;width:100%;margin:8px 0}input,textarea{box-sizing:border-box;width:100%;font:16px ui-monospace,monospace;padding:14px;border:1px solid #c8d2d2;border-radius:8px}label{display:block;margin:18px 0 8px;font-weight:bold}p{line-height:1.6}#status{white-space:pre-line}small{font-size:16px}button:disabled{opacity:.5}</style></head><body><main>
<h1>NFC 第一張卡設定</h1><p>卡片尾碼 23:90・獨立測試</p>
<section><p>請使用詠晨管理者 Google 帳號開啟。設定資料只會提供給管理者；重新開啟會取回同一組金鑰。</p>
<button id="load">開啟我的卡片設定</button><p id="status" role="status">尚未讀取設定。</p></section>
<section><h2>登記測試手機</h2><p>產生一次性設定碼，再貼到 NFC 備援打卡頁的「設定碼」欄位。</p>
<button id="issuePhone">產生手機設定碼</button><p id="codeStatus" role="status">設定碼有效 10 分鐘，只能使用一次。</p>
<div id="phoneSetup" hidden><label for="phoneCode">手機設定碼</label><input id="phoneCode" type="password" readonly autocomplete="off"><button data-copy="phoneCode">複製手機設定碼</button></div></section>
<section id="settings" hidden><p>金鑰已保存於私人測試服務。請直接複製到 NFC Utils，金鑰不必傳到聊天裡。</p>
<label for="base">基础网址</label><input id="base" readonly><button data-copy="base">複製基础网址</button>
<label for="template">自定义模板</label><textarea id="template" readonly rows="4"></textarea><button data-copy="template">複製自定义模板</button>
<label for="key1">新密钥 1：CMAC</label><input id="key1" type="password" readonly autocomplete="off"><button data-copy="key1">複製新密钥 1</button>
<label for="key2">新密钥 2：PICC</label><input id="key2" type="password" readonly autocomplete="off"><button data-copy="key2">複製新密钥 2</button>
<label for="key0">新密钥 0：卡片管理</label><input id="key0" type="password" readonly autocomplete="off"><button data-copy="key0">複製新密钥 0</button>
<p>請依引導先檢查目前金鑰，再依序更改 1、2、0。CMAC 選 1，PICC 選 2，讀取次數上限維持關閉。</p>
<button id="hide">隱藏設定</button></section></main><script>
const el=id=>document.getElementById(id);let busy=false;
el('load').onclick=()=>{if(busy)return;busy=true;el('load').disabled=true;el('status').textContent='正在確認管理者並讀取設定……';
google.script.run.withSuccessHandler(reply=>{busy=false;el('load').disabled=false;
if(!reply||!reply.ok){el('status').textContent=reply&&reply.code==='OWNER_REQUIRED'?'目前沒有辨識到詠晨管理者帳號。請先在 Safari 登入建立測試服務的 Google 帳號，再重開此頁。':'設定服務暫時無法確認，請稍後重新開啟；已保存的金鑰不會自動更換。';return;}
const data=reply.result;el('base').value=data.baseUrl;el('template').value=data.template;[0,1,2].forEach(n=>el('key'+n).value=data.keys[n]);el('settings').hidden=false;el('status').textContent='設定已保存。請使用下方複製按鈕。';
}).withFailureHandler(()=>{busy=false;el('load').disabled=false;el('status').textContent='目前無法連線，請重新開啟設定。';}).nfcOwnerCard01();};
let phoneRequestId=null;
el('issuePhone').onclick=()=>{el('issuePhone').disabled=true;el('codeStatus').textContent='正在確認管理者並產生設定碼……';
if(!phoneRequestId){const random=crypto.getRandomValues(new Uint8Array(16));phoneRequestId=Array.from(random,n=>n.toString(16).padStart(2,'0')).join('');}
google.script.run.withSuccessHandler(reply=>{el('issuePhone').disabled=false;
if(!reply||!reply.ok){el('codeStatus').textContent=reply&&reply.code==='OWNER_REQUIRED'?'請在 Safari 以詠晨管理者 Google 帳號開啟這一頁。':'暫時無法確認，請按同一按鈕重試。';return;}
phoneRequestId=null;el('phoneCode').value=reply.result.code;el('phoneSetup').hidden=false;el('codeStatus').textContent='手機設定碼已產生，有效 10 分鐘。請按下方「複製手機設定碼」。';
}).withFailureHandler(()=>{el('issuePhone').disabled=false;el('codeStatus').textContent='暫時無法連線，請按同一按鈕重試。';}).nfcOwnerIssueCode(phoneRequestId);};
document.querySelectorAll('[data-copy]').forEach(button=>button.onclick=async()=>{const field=el(button.dataset.copy);let copied=false;
try{await navigator.clipboard.writeText(field.value);copied=true;}catch(_){const oldType=field.type;if(oldType==='password')field.type='text';field.focus();field.select();try{copied=document.execCommand('copy');}catch(_){}if(oldType==='password')field.type='password';}
el(field.id==='phoneCode'?'codeStatus':'status').textContent=copied?'已複製：'+button.textContent.replace('複製',''):'無法自動複製，請長按欄位並選擇複製。';});
el('hide').onclick=()=>{['base','template','key0','key1','key2'].forEach(id=>el(id).value='');el('settings').hidden=true;el('status').textContent='已隱藏。需要時可再開啟同一組設定。';};
<\/script></body></html>`).addMetaTag('viewport', 'width=device-width,initial-scale=1');
}
