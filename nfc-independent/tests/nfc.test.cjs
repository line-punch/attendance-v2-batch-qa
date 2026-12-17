'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname, '..');
const context = vm.createContext({sjcl: {cipher: {}, exception: {invalid: Error}}});
for (const name of ['protocol.js', 'server/vendor/aes.js', 'server/crypto.js', 'server/clock-policy.js', 'server/service.js']) {
  vm.runInContext(fs.readFileSync(path.join(root, name), 'utf8'), context);
}
const {NfcCrypto: tagCrypto, NfcClockPolicy: policy, NfcService: service} = context;
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => crypto.createHmac('sha256', Buffer.from(key, 'hex')).update(value).digest('hex');
const adminId = 'NFC_TEST_ADMIN_20261217', adminKey = 'a3'.repeat(32);
const deviceId = 'test_device_id_000001', deviceKey = 'f2'.repeat(32);
const defaultTag = {enabled: true, profile: 'PICC_ENCRYPTED_EMPTY_MAC', uid: '04DE5F1EACC040', metaKey: '00'.repeat(16), readKey: '00'.repeat(16), siteId: 'TEST_SITE', siteName: '隔離感應點'};
function nodeCmac(key, message) {
  const block = input => {const cipher = crypto.createCipheriv('aes-128-ecb', key, null); cipher.setAutoPadding(false); return Buffer.concat([cipher.update(input), cipher.final()]);};
  const double = input => {const out = Buffer.alloc(16); for (let i = 15; i >= 0; i--) out[i] = (input[i] << 1) | ((input[i + 1] || 0) >>> 7); if (input[0] & 128) out[15] ^= 135; return out;};
  const xor = (a, b) => Buffer.from(a.map((value, index) => value ^ b[index]));
  const first = double(block(Buffer.alloc(16))), second = double(first), count = Math.max(1, Math.ceil(message.length / 16));
  const last = Buffer.alloc(16); message.copy(last, 0, (count - 1) * 16);
  const complete = message.length > 0 && message.length % 16 === 0;
  if (!complete) last[message.length % 16] = 128;
  let state = Buffer.alloc(16);
  for (let i = 0; i < count - 1; i++) state = block(xor(state, message.subarray(i * 16, i * 16 + 16)));
  return block(xor(state, xor(last, complete ? first : second)));
}
function proof(counter, tag = defaultTag) {
  const count = Buffer.alloc(3); count.writeUIntLE(counter, 0, 3);
  const plain = Buffer.concat([Buffer.from('c7' + tag.uid, 'hex'), count, Buffer.alloc(5)]);
  const cipher = crypto.createCipheriv('aes-128-cbc', Buffer.from(tag.metaKey, 'hex'), Buffer.alloc(16)); cipher.setAutoPadding(false);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]).toString('hex');
  const session = nodeCmac(Buffer.from(tag.readKey, 'hex'), Buffer.concat([Buffer.from('3cc300010080' + tag.uid, 'hex'), count]));
  const mac = nodeCmac(session, Buffer.alloc(0)).filter((_, index) => index % 2 === 1).toString('hex');
  return {tagId: 'T01', e: encrypted, c: mac};
}
function harness() {
  let epoch = Date.parse('2026-12-17T00:30:00Z'), number = 0, afterPersist = false;
  const events = [];
  const config = {environment: 'ISOLATED_TEST', adminId, adminKey,
    employees: {TEST001: {name: '測試員工', company: 'TEST_CO', active: true, allowedSites: ['TEST_SITE']}}, tags: {T01: {...defaultTag}}};
  const store = {transaction: fn => fn(structuredClone(events)), append: event => {events.push(JSON.parse(JSON.stringify(event))); if (afterPersist) {afterPersist = false; throw Error('REPLY_LOST');}}};
  const api = service.create({store, config, now: () => epoch, crypto: {hmac, sha256: digest, equal: tagCrypto.equal}});
  function call(operation, args = {}, options = {}) {
    const admin = ['ISSUE', 'DEVICES', 'REVOKE'].includes(operation);
    const request = {v: 1, deviceId: options.deviceId || (admin ? adminId : deviceId), requestId: options.requestId || 'request_' + String(++number).padStart(16, '0'), operation, args, issuedAt: epoch};
    request.signature = hmac(options.key || (admin ? adminKey : deviceKey), service.canonical(request));
    if (options.reorder) request.args = Object.fromEntries(Object.entries(args).reverse());
    return api.handle(request);
  }
  function enroll(options = {}) {
    const code = crypto.randomBytes(32).toString('hex');
    assert.equal(call('ISSUE', {employeeId: 'TEST001', codeHash: digest(code)}).ok, true);
    const result = call('ENROLL', {code, keyHex: options.key || deviceKey}, options);
    assert.equal(result.ok, true);
    return code;
  }
  function claim(counter) { const result = call('CLAIM', proof(counter)); assert.equal(result.ok, true); return result.result.grantId; }
  return {api, call, enroll, claim, config, events, setTime: value => {epoch = Date.parse(value);}, advance: ms => {epoch += ms;}, loseReply: () => {afterPersist = true;}};
}
test('AES-CMAC passes independent NIST SP800-38B known answers', () => {
  const key = tagCrypto.bytes('2b7e151628aed2a6abf7158809cf4f3c', 16);
  const vectors = [['', 'bb1d6929e95937287fa37d129b756746'], ['6bc1bee22e409f96e93d7e117393172a', '070a16b46b4d4144f79bdd9dd04a287c']];
  for (const [input, expected] of vectors) assert.equal(tagCrypto.hex(tagCrypto.cmac(key, input ? tagCrypto.bytes(input, input.length / 2) : [])).toLowerCase(), expected);
});
test('SJCL AES matches Node OpenSSL for 100 random blocks', () => {
  for (let index = 0; index < 100; index++) {
    const key = crypto.randomBytes(16), input = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-128-ecb', key, null); cipher.setAutoPadding(false);
    const expected = Buffer.concat([cipher.update(input), cipher.final()]);
    const actual = tagCrypto.block([...key], [...input]);
    assert.equal(tagCrypto.hex(actual).toLowerCase(), expected.toString('hex'));
    assert.equal(tagCrypto.hex(tagCrypto.block([...key], actual, true)).toLowerCase(), input.toString('hex'));
  }
});
test('NXP published encrypted PICC + empty MAC example authenticates counter 61', () => {
  const value = tagCrypto.verify(defaultTag, {e: 'EF963FF7828658A599F3041510671E88', c: '94EED9EE65337086'});
  assert.equal(value.uid, defaultTag.uid); assert.equal(value.counter, 61);
  assert.throws(() => tagCrypto.verify(defaultTag, {e: 'EF963FF7828658A599F3041510671E88', c: '94EED9EE65337087'}));
});
test('real AES verifies arbitrary counters and unique keys independently', () => {
  const tag = {...defaultTag, metaKey: crypto.randomBytes(16).toString('hex'), readKey: crypto.randomBytes(16).toString('hex')};
  for (const counter of [0, 1, 255, 256, 65535, 65536, 0xffffff]) assert.equal(tagCrypto.verify(tag, proof(counter, tag)).counter, counter);
  assert.throws(() => tagCrypto.verify({...tag, readKey: defaultTag.readKey}, proof(1, tag)));
  assert.throws(() => tagCrypto.verify({...tag, uid: '04DE5F1EACC041'}, proof(1, tag)));
});
test('enrollment has no LINE or GPS dependency and exposes no secret', () => {
  const h = harness(); h.enroll();
  const result = h.call('PROFILE'); assert.equal(result.result.employeeId, 'TEST001');
  assert.deepEqual(Array.from(result.result.allowed), ['上班']);
  assert.equal(JSON.stringify(result).includes(deviceKey), false);
  assert.equal(JSON.stringify(h.call('DEVICES')).includes(deviceKey), false);
  assert.equal(h.call('PROFILE', {}, {key: 'ff'.repeat(32)}).code, 'AUTH_REQUIRED');
});
test('transport member reordering preserves signatures and idempotent retries', () => {
  const h = harness(); h.enroll();
  const scan = h.call('CLAIM', proof(1), {reorder: true}); assert.equal(scan.ok, true);
  const args = {grantId: scan.result.grantId, type: '上班', expectedDate: '2026-12-17'};
  const options = {requestId: 'ordered_request_0001', reorder: true};
  assert.equal(h.call('PUNCH', args, options).ok, true);
  assert.equal(h.call('PUNCH', args, {...options, reorder: false}).duplicate, true);
  assert.equal(h.events.filter(event => event.kind === 'PUNCH').length, 1);
});
test('one-time enrollment code cannot enroll a second phone', () => {
  const h = harness(), code = h.enroll();
  assert.equal(h.call('ENROLL', {code, keyHex: deviceKey}, {deviceId: 'test_second_phone_001'}).code, 'ENROLL_INVALID');
});
test('expired and revoked phone credentials are rejected', () => {
  const h = harness(); h.enroll(); h.call('REVOKE', {deviceId});
  assert.equal(h.call('PROFILE').code, 'AUTH_REQUIRED');
  const other = harness(); other.enroll(); other.advance(31 * 86400000);
  assert.equal(other.call('PROFILE').code, 'AUTH_REQUIRED');
});
test('opening/profile alone does not create a clock or consume tag counters', () => {
  const h = harness(); h.enroll(); h.call('PROFILE'); h.call('PROFILE');
  assert.equal(h.events.some(event => ['CLAIM', 'PUNCH'].includes(event.kind)), false);
});
test('tampered proof, replay and unauthorized site fail closed', () => {
  const h = harness(); h.enroll();
  const wrong = proof(2); wrong.c = '0'.repeat(16);
  assert.equal(h.call('CLAIM', wrong).code, 'TAG_INVALID');
  h.claim(2);
  assert.equal(h.call('CLAIM', proof(2)).code, 'TAG_REPLAY');
  assert.equal(h.call('CLAIM', proof(1)).code, 'TAG_REPLAY');
  h.config.employees.TEST001.allowedSites = [];
  assert.equal(h.call('CLAIM', proof(3)).code, 'SITE_NOT_PERMITTED');
});
test('lost write reply is found by original ID after service restart', () => {
  const h = harness(); h.enroll(); const grantId = h.claim(1);
  const args = {grantId, type: '上班', expectedDate: '2026-12-17'}, requestId = 'original_request_0001';
  h.loseReply(); assert.equal(h.call('PUNCH', args, {requestId}).code, 'RESULT_UNKNOWN');
  const recovered = h.call('LOOKUP', {requestId});
  assert.equal(recovered.result.eventKind, 'PUNCH'); assert.equal(recovered.result.source, 'NFC');
  h.advance(180000);
  assert.equal(h.call('PUNCH', args, {requestId}).duplicate, true);
  assert.equal(h.events.filter(event => event.kind === 'PUNCH').length, 1);
  assert.equal(h.call('PUNCH', {...args, type: '下班'}, {requestId}).code, 'REQUEST_CONFLICT');
});
test('grant is device-bound, expires and can only create one clock', () => {
  const h = harness(); h.enroll(); const grantId = h.claim(1);
  h.enroll({deviceId: 'test_second_phone_001'});
  const args = {grantId, type: '上班', expectedDate: '2026-12-17'};
  assert.equal(h.call('PUNCH', args, {deviceId: 'test_second_phone_001'}).code, 'SCAN_REQUIRED');
  assert.equal(h.call('PUNCH', args).ok, true);
  assert.equal(h.call('PUNCH', args).code, 'SCAN_REQUIRED');
  const nextGrant = h.claim(2); h.advance(120001);
  assert.equal(h.call('PUNCH', {...args, grantId: nextGrant}).code, 'SCAN_REQUIRED');
});
test('later scans do not invalidate a different employee pending grant', () => {
  const h = harness(); h.enroll(); const first = h.claim(1); h.claim(2);
  assert.equal(h.call('PUNCH', {grantId: first, type: '上班', expectedDate: '2026-12-17'}).ok, true);
});
test('Taiwan midnight requires a fresh scan, preserving original saved requests', () => {
  const h = harness(); h.enroll(); h.setTime('2026-12-17T15:59:50Z'); const grantId = h.claim(1);
  h.advance(20000);
  assert.equal(h.call('PUNCH', {grantId, type: '上班', expectedDate: '2026-12-17'}).code, 'CLOCK_DAY_CHANGED');
});
test('four buttons preserve sequence across GPS seed and NFC entries', () => {
  const h = harness(); h.enroll();
  h.events.push({id: 'baseline_clock_0001', kind: 'TEST_BASELINE', data: {row: {employeeId: 'TEST001', company: 'TEST_CO', date: '2026-12-17', time: '08:00:00', type: '上班', source: 'GPS', shiftCode: 'STANDARD', segment: 1}}});
  let grantId = h.claim(1);
  assert.equal(h.call('PUNCH', {grantId, type: '返回', expectedDate: '2026-12-17'}).code, 'CLOCK_LEAVE_REQUIRED');
  assert.equal(h.call('PUNCH', {grantId, type: '中途離開', expectedDate: '2026-12-17'}).ok, true);
  h.advance(60000); grantId = h.claim(2);
  assert.equal(h.call('PUNCH', {grantId, type: '下班', expectedDate: '2026-12-17'}).code, 'CLOCK_RETURN_REQUIRED');
  const back = h.call('PUNCH', {grantId, type: '返回', expectedDate: '2026-12-17'});
  assert.equal(back.result.segment, 2);
  h.advance(60000); grantId = h.claim(3);
  assert.equal(h.call('PUNCH', {grantId, type: '下班', expectedDate: '2026-12-17'}).ok, true);
  assert.deepEqual(Array.from(h.call('PROFILE').result.allowed), []);
});
test('disabled employee, missing scan and anonymous calls are rejected', () => {
  const h = harness();
  assert.equal(h.call('PROFILE').code, 'AUTH_REQUIRED'); h.enroll();
  assert.equal(h.call('PUNCH', {grantId: 'invented_grant_001', type: '上班', expectedDate: '2026-12-17'}).code, 'SCAN_REQUIRED');
  h.config.employees.TEST001.active = false;
  assert.equal(h.call('PROFILE').code, 'EMPLOYEE_DISABLED');
});
test('official runtime policy and NFC policy agree on sequence and shift matrix', () => {
  const employee = {employeeId: 'TEST001', company: 'TEST_CO'};
  const sandbox = vm.createContext({module: {exports: {}}, V2StaffTables: {nearest: () => ({code: 'TEST_SITE', name: 'Test', distance: 1, radius: 50})},
    V2StaffAccess: {compile: () => ({staff: () => employee})}, staffCompanyCompatible_: (a, b) => a.employeeId === b.employeeId && a.company === b.company});
  vm.runInContext(fs.readFileSync(path.join(__dirname, 'production-clock.fixture.cjs'), 'utf8'), sandbox);
  const current = {date: '2026-12-17', time: '09:30:00', utc: '2026-12-17T01:30:00Z', epochMs: Date.parse('2026-12-17T01:30:00Z')};
  const base = {employeeId: 'TEST001', company: 'TEST_CO', kind: 'CLOCK', date: current.date, source: 'GPS', segment: 1, shiftCode: 'EARLY'};
  const sequences = [[], ['上班'], ['上班', '中途離開'], ['上班', '中途離開', '返回'], ['上班', '下班']];
  let count = 0;
  for (const sequence of sequences) for (const missing of [false, true]) for (const eligible of [false, true]) for (const type of policy.types) {
    const rows = sequence.map((value, index) => ({...base, type: value, time: '08:' + String(index * 5).padStart(2, '0') + ':00', requestId: 'prior_clock_' + index}));
    const tx = {list: () => rows, hasClockInRequest: () => missing, create: () => {}};
    const original = sandbox.module.exports.create({verifyLine: () => ({source: 'VERIFIED_LINE_ID_TOKEN', sub: 'U' + '0'.repeat(32)}), loadTables: () => ({bindings: {}, sites: []}),
      normalStore: {transaction: callback => callback(tx), read: callback => callback(tx)}, clock: {now: () => current}, flags: {GPS_CLOCK: true}, shiftEligibleIds: eligible ? ['TEST001'] : []});
    const result = original.handle({operation: 'GPS_CLOCK', args: {requestId: 'parity_request_001', type, capturedAt: current.epochMs, lat: 0, lng: 0, accuracy: 1, shiftCode: 'STANDARD'}});
    let candidate;
    try {candidate = {ok: true, ...policy.prepare({rows, now: current, employee: {...employee, shiftEligible: eligible}, hasClockInRequest: missing, type, shiftCode: 'STANDARD'})};}
    catch (error) {candidate = {ok: false, code: error.message};}
    assert.equal(candidate.ok, result.ok, JSON.stringify({sequence, missing, eligible, type, result, candidate}));
    if (!result.ok) assert.equal(candidate.code, result.code);
    else {assert.equal(candidate.shiftCode, result.request.shiftCode); assert.equal(candidate.segment, result.request.segment);}
    count++;
  }
  assert.equal(count, 80);
});

test('browser Web Crypto creates a non-exportable credential and compatible signatures', async () => {
  const browser = vm.createContext({window: {}, TextEncoder, crypto: crypto.webcrypto});
  vm.runInContext(fs.readFileSync(path.join(root, 'protocol.js'), 'utf8'), browser);
  vm.runInContext(fs.readFileSync(path.join(root, 'auth.js'), 'utf8'), browser);
  const auth = browser.window.NfcAuth, key = await auth.importKey(deviceKey);
  assert.equal(key.extractable, false);
  await assert.rejects(crypto.webcrypto.subtle.exportKey('raw', key));
  const signed = await auth.signed({deviceId, key}, 'PUNCH', {type: '中途離開', grantId: 'test_grant_00000001'}, 'browser_request_001');
  assert.equal(signed.signature, hmac(deviceKey, service.canonical(signed)));
  assert.equal(JSON.stringify(signed).includes(deviceKey), false);
});

test('Apps Script adapter holds one lock, verifies saved rows and recovers after a lost write reply', () => {
  const rows = [['EVENT_ID', 'EVENT_JSON', 'SHA256']];
  let locked = false, failFlush = false, count = 0, activeOwner = '';
  const props = new Map([['NFC_MODE', 'ISOLATED_TEST'], ['NFC_TEST_BOOK', 'TEST_BOOK'], ['NFC_ADMIN_KEY', adminKey], ['NFC_TEST_TAGS', JSON.stringify({T01: defaultTag})]]);
  const sheet = {getLastColumn: () => 3, getLastRow: () => rows.length, getRange(row, column, rowCount, columnCount) {
    return {getValues: () => rows.slice(row - 1, row - 1 + rowCount).map(item => item.slice(column - 1, column - 1 + columnCount)),
      setNumberFormat() {return this;}, setValues(values) {
        assert.equal(locked, true);
        values.forEach((item, index) => {rows[row - 1 + index] = structuredClone(item);});
        return this;
      }};
  }};
  const sandbox = vm.createContext({sjcl: {cipher: {}, exception: {invalid: Error}},
    Session: {getActiveUser: () => ({getEmail: () => activeOwner}), getEffectiveUser: () => ({getEmail: () => 'owner@example.invalid'})},
    PropertiesService: {getScriptProperties: () => ({getProperty: key => props.get(key)})},
    SpreadsheetApp: {openById(id) {
      assert.equal(id, 'TEST_BOOK');
      return {getName: () => 'YC_NFC_INDEPENDENT_TEST_20261217', getSheetByName: name => name === 'NFC測試流水' ? sheet : null};
    }, flush() {if (failFlush) {failFlush = false; throw Error('NETWORK_INTERRUPTION');}}},
    LockService: {getScriptLock: () => ({tryLock() {assert.equal(locked, false); locked = true; return true;}, releaseLock() {assert.equal(locked, true); locked = false;}})},
    Utilities: {Charset: {UTF_8: 'utf8'}, DigestAlgorithm: {SHA_256: 'sha256'},
      newBlob: value => ({getBytes: () => [...Buffer.from(value)]}),
      computeDigest: (_, value) => [...crypto.createHash('sha256').update(value).digest()],
      computeHmacSha256Signature: (value, key) => [...crypto.createHmac('sha256', Buffer.from(key)).update(Buffer.from(value)).digest()]}
  });
  vm.runInContext(fs.readFileSync(path.join(root, 'NfcIndependentTest.gs'), 'utf8'), sandbox);
  function call(operation, args, isAdmin = false, requestId = 'gas_request_' + String(++count).padStart(16, '0')) {
    const request = {v: 1, deviceId: isAdmin ? adminId : deviceId, requestId, operation, args, issuedAt: Date.now()};
    request.signature = hmac(isAdmin ? adminKey : deviceKey, service.canonical(request));
    const response = sandbox.nfcCall(request);
    assert.equal(locked, false);
    return response;
  }
  assert.equal(sandbox.nfcOwnerIssueCode('aa'.repeat(16)).code, 'OWNER_REQUIRED');
  activeOwner = 'different@example.invalid';
  assert.equal(sandbox.nfcOwnerIssueCode('aa'.repeat(16)).code, 'OWNER_REQUIRED');
  activeOwner = 'owner@example.invalid';
  const ownerIssued = sandbox.nfcOwnerIssueCode('aa'.repeat(16));
  assert.equal(ownerIssued.ok, true);
  assert.equal(ownerIssued.result.code.length, 64);
  const priorRows = rows.length;
  assert.equal(sandbox.nfcOwnerIssueCode('aa'.repeat(16)).result.code, ownerIssued.result.code);
  assert.equal(rows.length, priorRows);
  activeOwner = '';
  const code = '77'.repeat(32);
  assert.equal(call('ISSUE', {employeeId: 'TEST001', codeHash: digest(code)}, true).ok, true);
  assert.equal(call('ENROLL', {code, keyHex: deviceKey}).ok, true);
  const claim = call('CLAIM', proof(1)); assert.equal(claim.ok, true);
  const date = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
  const args = {grantId: claim.result.grantId, type: '上班', expectedDate: date};
  failFlush = true;
  assert.equal(call('PUNCH', args, false, 'lost_gas_request_001').code, 'RESULT_UNKNOWN');
  const lookup = call('LOOKUP', {requestId: 'lost_gas_request_001'});
  assert.equal(lookup.result.eventKind, 'PUNCH'); assert.equal(lookup.result.source, 'NFC');
  assert.equal(call('PUNCH', args, false, 'lost_gas_request_001').duplicate, true);
  assert.equal(rows.slice(1).filter(row => JSON.parse(row[1]).kind === 'PUNCH').length, 1);
  rows[1][1] += ' ';
  assert.equal(call('PROFILE', {}).code, 'RESULT_UNKNOWN');
});
