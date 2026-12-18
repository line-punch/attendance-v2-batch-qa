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
  var tags=JSON.parse(props.getProperty('NFC_TEST_TAGS')||'{}');
  var until=Number(props.getProperty('NFC_REHEARSAL_UNTIL')||0),now=Date.now();
  if(tags.CARD01&&tags.CARD01.enabled===false&&until>now&&until<=now+30*60000)tags.CARD01=Object.assign({},tags.CARD01,{enabled:true});
  return {
    environment: 'ISOLATED_TEST',
    adminId: 'NFC_TEST_ADMIN_20261217',
    adminKey: props.getProperty('NFC_ADMIN_KEY'),
    employees: {TEST001: {name: 'NFC測試員工', active: true, company: 'TEST_CO', allowedSites: ['TEST_SITE'], shiftEligible: false}},
    tags: tags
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
function nfcOwnerIssueCode(requestId) {
  var active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) return {ok: false, code: 'OWNER_REQUIRED'};
  if (!/^[a-f0-9]{32}$/.test(requestId || '')) return {ok: false, code: 'INVALID_INPUT'};
  var config = nfcConfig_();
  function sign(value) {
    return NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(value).getBytes(), NfcCrypto.bytes(config.adminKey, 32))).toLowerCase();
  }
  // A PRF keyed by the private random administrator key creates an unpredictable
  // code. The browser's request ID makes an interrupted owner action idempotent.
  var code = sign('owner-enrollment-' + requestId);
  var request = {v: 1, deviceId: config.adminId, requestId: 'OWNER_' + requestId, operation: 'ISSUE', args: {employeeId: 'TEST001', codeHash: nfcHash_(code)}, issuedAt: Date.now()};
  request.signature = sign(NfcService.canonical(request));
  var result = nfcCall(request);
  if (!result.ok) return result;
  return {ok: true, result: {employeeId: 'TEST001', code: code}};
}
function doGet(event) {
  if(event.parameter.rehearsal==='1')return nfcRehearsalOwnerPage_();
  if (event.parameter.setup === 'card1') return nfcCardSetupPage_();
  var channel = String(event.parameter.channel || '');
  if (!/^[a-f0-9]{48}$/.test(channel)) return HtmlService.createHtmlOutput('NFC 測試服務，請從專用打卡頁進入。');
  var origin = 'https://line-punch.github.io';
  var html = '<!doctype html><meta charset="utf-8"><script>' +
    'const origin=' + JSON.stringify(origin) + ',channel=' + JSON.stringify(channel) + ';' +
    'window.addEventListener("message",event=>{' +
    'if(event.origin!==origin||event.source!==window.top||!event.data||event.data.channel!==channel||event.data.kind!=="NFC_CALL")return;' +
    'const id=event.data.id;if(typeof id!=="string"||!/^[a-f0-9]{32}$/.test(id))return;' +
    'const runner=google.script.run.withSuccessHandler(result=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result},origin))' +
    '.withFailureHandler(()=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result:{ok:false,code:"SERVICE_UNAVAILABLE"}},origin));' +
    'if(event.data.request&&event.data.request.operation==="OWNER_ISSUE")runner.nfcOwnerIssueCode(event.data.request.requestId);else runner.nfcCall(event.data.request);' +
    '});window.top.postMessage({kind:"NFC_READY",channel},origin);<\/script>';
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function nfcSmokeTestOwner() {
  var active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) throw Error('OWNER_REQUIRED');
  var props = PropertiesService.getScriptProperties(), config = nfcConfig_();
  var previous = props.getProperty('NFC_SMOKE_RESULT');
  if (previous) {console.log(previous); return;}
  var tag = config.tags.T01;
  if (!tag || tag.uid !== '04DE5F1EACC040' || tag.metaKey !== '00000000000000000000000000000000' || tag.readKey !== '00000000000000000000000000000000') throw Error('OFFICIAL_SAMPLE_REQUIRED');
  var run = Utilities.getUuid().replace(/-/g, ''), sequence = 0;
  function sign(key, value) {
    return NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(value).getBytes(), NfcCrypto.bytes(key, 32))).toLowerCase();
  }
  var deviceId = 'SMOKE_DEVICE_' + run;
  var deviceKey = sign(config.adminKey, 'test-device-' + run);
  var code = sign(config.adminKey, 'test-enrollment-' + run);
  function call(operation, args, admin, original) {
    var request = {v: 1, deviceId: admin ? config.adminId : deviceId, requestId: original || 'SMOKE_' + run + '_' + (++sequence), operation: operation, args: args, issuedAt: Date.now()};
    request.signature = sign(admin ? config.adminKey : deviceKey, NfcService.canonical(request));
    return nfcCall(request);
  }
  var checks = [];
  function requireOk(name, result) {
    if (!result.ok) throw Error(name + ':' + result.code);
    checks.push(name);
    return result.result;
  }
  requireOk('issue-enrollment', call('ISSUE', {employeeId: 'TEST001', codeHash: nfcHash_(code)}, true));
  requireOk('enroll-phone', call('ENROLL', {code: code, keyHex: deviceKey}));
  try {
    var profile = requireOk('independent-profile', call('PROFILE', {}));
    var claim = requireOk('nxp-real-crypto', call('CLAIM', {tagId: 'T01', e: 'EF963FF7828658A599F3041510671E88', c: '94EED9EE65337086'}));
    var id = 'SMOKE_PUNCH_' + run;
    var args = {grantId: claim.grantId, type: '上班', expectedDate: profile.date};
    var saved = requireOk('durable-clock-write', call('PUNCH', args, false, id));
    var lookup = requireOk('saved-request-lookup', call('LOOKUP', {requestId: id}));
    var duplicate = call('PUNCH', args, false, id);
    if (!duplicate.ok || !duplicate.duplicate || lookup.requestId !== id || saved.source !== 'NFC') throw Error('READBACK_MISMATCH');
    checks.push('idempotent-retry');
  } finally {
    requireOk('revoke-test-phone', call('REVOKE', {deviceId: deviceId}, true));
  }
  if (call('PROFILE', {}).code !== 'AUTH_REQUIRED') throw Error('REVOKE_NOT_EFFECTIVE');
  checks.push('revocation-effective');
  var result = JSON.stringify({environment: 'ISOLATED_TEST', employeeId: 'TEST001', checks: checks, sampleOnly: true, physicalTagTested: false, productionWrites: 0});
  props.setProperty('NFC_SMOKE_RESULT', result);
  console.log(result);
}
