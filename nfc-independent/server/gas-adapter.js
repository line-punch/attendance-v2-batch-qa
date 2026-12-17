'use strict';
// A new standalone test project. Source IDs and employee data are never read.
function nfcInitializeTest() {
  var active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) throw Error('OWNER_REQUIRED');
  var props = PropertiesService.getScriptProperties();
  if (!/^[a-f0-9]{64}$/.test(props.getProperty('NFC_ADMIN_KEY') || '')) throw Error('ADMIN_KEY_REQUIRED');
  if (props.getProperty('NFC_TEST_BOOK')) throw Error('ALREADY_INITIALIZED');
  var book = SpreadsheetApp.create('YC_NFC_INDEPENDENT_TEST_20261217');
  var sheet = book.getSheets()[0];
  sheet.setName('NFC測試流水');
  sheet.getRange(1, 1, 1, 3).setValues([['EVENT_ID', 'EVENT_JSON', 'SHA256']]);
  sheet.setFrozenRows(1);
  props.setProperties({NFC_TEST_BOOK: book.getId(), NFC_MODE: 'ISOLATED_TEST'});
  console.log('NFC isolated test initialized.');
}
function nfcConfig_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('NFC_MODE') !== 'ISOLATED_TEST') throw Error('TEST_MODE_REQUIRED');
  return {
    environment: 'ISOLATED_TEST',
    adminId: 'NFC_TEST_ADMIN_20261217',
    adminKey: props.getProperty('NFC_ADMIN_KEY'),
    employees: {TEST001: {name: 'NFC測試員工', active: true, company: 'TEST_CO', allowedSites: ['TEST_SITE'], shiftEligible: false}},
    tags: JSON.parse(props.getProperty('NFC_TEST_TAGS') || '{}')
  };
}
function nfcHash_(text) {
  return NfcCrypto.hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)).toLowerCase();
}
function nfcStore_() {
  var props = PropertiesService.getScriptProperties();
  var book = SpreadsheetApp.openById(props.getProperty('NFC_TEST_BOOK'));
  if (book.getName() !== 'YC_NFC_INDEPENDENT_TEST_20261217') throw Error('TEST_BOOK_REQUIRED');
  var sheet = book.getSheetByName('NFC測試流水');
  var expected = ['EVENT_ID', 'EVENT_JSON', 'SHA256'];
  if (!sheet || sheet.getLastColumn() !== 3 || JSON.stringify(sheet.getRange(1, 1, 1, 3).getValues()[0]) !== JSON.stringify(expected)) throw Error('JOURNAL_SCHEMA_INVALID');
  var locked = false;
  return {
    transaction: function (callback) {
      var lock = LockService.getScriptLock();
      if (!lock.tryLock(15000)) throw Error('BUSY');
      locked = true;
      try {
        var values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues() : [];
        var events = values.map(function (row) {
          if (nfcHash_(row[1]) !== row[2]) throw Error('JOURNAL_INTEGRITY_INVALID');
          var event = JSON.parse(row[1]);
          if (event.id !== row[0]) throw Error('JOURNAL_INTEGRITY_INVALID');
          return event;
        });
        return callback(events);
      } finally {
        locked = false;
        lock.releaseLock();
      }
    },
    append: function (event) {
      if (!locked) throw Error('LOCK_REQUIRED');
      var serialized = JSON.stringify(event);
      if (serialized.length > 30000) throw Error('EVENT_TOO_LARGE');
      var row = [event.id, serialized, nfcHash_(serialized)], index = sheet.getLastRow() + 1;
      sheet.getRange(index, 1, 1, 3).setNumberFormat('@').setValues([row]);
      SpreadsheetApp.flush();
      if (JSON.stringify(sheet.getRange(index, 1, 1, 3).getValues()[0]) !== JSON.stringify(row)) throw Error('WRITE_RESULT_UNKNOWN');
    }
  };
}
function nfcCall(request) {
  try {
    if (JSON.stringify(request).length > 8192) throw Error('REQUEST_TOO_LARGE');
    var service = NfcService.create({
      store: nfcStore_(), config: nfcConfig_(), now: Date.now,
      crypto: {
        equal: NfcCrypto.equal, sha256: nfcHash_,
        hmac: function (key, value) {
          return NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(value).getBytes(), NfcCrypto.bytes(key, 32))).toLowerCase();
        }
      }
    });
    return service.handle(request);
  } catch (_) { return {ok: false, code: 'SERVICE_UNAVAILABLE'}; }
}
function doGet(event) {
  var channel = String(event.parameter.channel || '');
  if (!/^[a-f0-9]{48}$/.test(channel)) return HtmlService.createHtmlOutput('NFC 測試服務，請從專用打卡頁進入。');
  var origin = 'https://line-punch.github.io';
  var html = '<!doctype html><meta charset="utf-8"><script>' +
    'const origin=' + JSON.stringify(origin) + ',channel=' + JSON.stringify(channel) + ';' +
    'window.addEventListener("message",event=>{' +
    'if(event.origin!==origin||event.source!==window.top||!event.data||event.data.channel!==channel||event.data.kind!=="NFC_CALL")return;' +
    'const id=event.data.id;if(typeof id!=="string"||!/^[a-f0-9]{32}$/.test(id))return;' +
    'google.script.run.withSuccessHandler(result=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result},origin))' +
    '.withFailureHandler(()=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result:{ok:false,code:"SERVICE_UNAVAILABLE"}},origin)).nfcCall(event.data.request);' +
    '});window.top.postMessage({kind:"NFC_READY",channel},origin);<\/script>';
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
