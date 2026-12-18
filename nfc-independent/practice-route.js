'use strict';
// Browser routing only. Never changes a formal employee credential or sends a
// formal punch. The real card's NDEF stays unchanged. Explicit opt-in expires.
window.NfcRehearsal = (function(){
 const key='yc-nfc-rehearsal-mode-v1',period=20*60000;
 function clear(){try{localStorage.removeItem(key);}catch(_){}}
 function active(){try{const v=JSON.parse(localStorage.getItem(key)||'null'),now=Date.now();if(v?.v===1&&Number.isSafeInteger(v.until)&&v.until>now&&v.until<=now+period)return v;clear();return null;}catch(_){clear();return null;}}
 function start(){
  if(sessionStorage.getItem('yc-nfc-staff-pending'))throw Error('有正式打卡結果待確認，請先回正式頁查核原單。');
  const value={v:1,until:Date.now()+period};localStorage.setItem(key,JSON.stringify(value));return value;
 }
 function route(){
  if(!/\/nfc-independent\/(?:index\.html)?$/.test(location.pathname)||!active()||sessionStorage.getItem('yc-nfc-staff-pending'))return;
  window.NFC_REHEARSAL_REDIRECTING=true;
  location.replace(new URL('practice/'+location.hash,new URL('./',location.href)).href);
 }
 route();return {active,start,clear,key};
})();
