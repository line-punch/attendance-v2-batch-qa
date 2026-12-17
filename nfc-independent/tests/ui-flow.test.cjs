'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const settle = () => new Promise(resolve => setImmediate(resolve));
async function page(initialPending) {
  const nodes = new Map(), events = new Map(), calls = [];
  class Element {
    constructor() {this.hidden = false; this.disabled = false; this.value = ''; this.textContent = ''; this.events = {}; this.dataset = {};}
    addEventListener(name, action) {this.events[name] = action;}
    click() {return this.events.click?.();}
    replaceChildren() {}
    append() {}
  }
  const element = id => {if (!nodes.has(id)) nodes.set(id, new Element()); return nodes.get(id);};
  const punches = ['上班', '下班', '中途離開', '返回'].map(type => {const item = new Element(); item.dataset.type = type; return item;});
  const storage = new Map();
  if (initialPending) storage.set('yc-nfc-pending', JSON.stringify(initialPending));
  const location = {pathname: '/nfc-independent/', hash: ''};
  const profile = {ok: true, result: {employeeId: 'TEST001', name: 'Test', date: '2026-12-17', allowed: ['上班'], shiftEligible: false, todayShift: null}};
  const sandbox = vm.createContext({window: {NFC_TEST_ENDPOINT: 'test', addEventListener: (name, action) => events.set(name, action)},
    document: {getElementById: element, querySelectorAll: () => punches, createElement: () => new Element(), addEventListener() {}},
    location, history: {replaceState(_, __, pathname) {location.pathname = pathname; location.hash = '';}}, URLSearchParams,
    sessionStorage: {getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key)},
    NfcAuth: {load: async () => ({deviceId: 'test_phone_000001'}), signed: async (_, operation, args, requestId) => ({operation, args, requestId})},
    NfcTransport: () => async request => {
      calls.push(request);
      if (request.operation === 'PROFILE') return profile;
      if (request.operation === 'LOOKUP') return {ok: true, result: {eventKind: 'PUNCH', requestId: initialPending.requestId, employeeId: 'TEST001', source: 'NFC', date: '2026-12-17', time: '08:30:00', type: '上班'}};
      throw Error('Unexpected network operation');
    }
  });
  await vm.runInContext(fs.readFileSync(path.join(__dirname, '../integration/prototype-frontend-v5/app.js'), 'utf8'), sandbox);
  return {nodes, calls, storage, element, async scan() {
    location.hash = '#t=T01&e=81F4ACFD08B3D3F384159C93821052D1&c=3FF600FB7F6909DC';
    events.get('hashchange')();
    await settle();
    assert.equal(location.hash, '');
  }};
}
test('reusing an existing tab accepts a fresh NFC fragment without reloading', async () => {
  const p = await page();
  assert.equal(p.element('scan').disabled, true);
  await p.scan();
  assert.equal(p.element('scan').disabled, false);
  assert.match(p.element('status').textContent, /新的感應資料/);
  assert.equal(p.calls.some(call => ['CLAIM', 'PUNCH'].includes(call.operation)), false);
});
test('a new scan waits for the unresolved original punch and never replaces its request', async () => {
  const original = {requestId: 'original_punch_000001', operation: 'PUNCH', args: {grantId: 'original_grant_000001', type: '上班', expectedDate: '2026-12-17'}};
  const p = await page(original);
  await p.scan();
  assert.deepEqual(JSON.parse(p.storage.get('yc-nfc-pending')), original);
  assert.equal(p.element('scan').disabled, true);
  assert.match(p.element('status').textContent, /先查核上一筆/);
  await p.element('lookup').click();
  await settle();
  assert.equal(p.storage.has('yc-nfc-pending'), false);
  assert.equal(p.element('scan').disabled, false);
  assert.match(p.element('status').textContent, /新的感應資料/);
  assert.equal(p.calls.filter(call => call.operation === 'LOOKUP')[0].args.requestId, original.requestId);
  assert.equal(p.calls.some(call => ['CLAIM', 'PUNCH'].includes(call.operation)), false);
});
