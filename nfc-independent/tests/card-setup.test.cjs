'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function harness() {
  let active = '', locked = false, busy = false, writes = 0, failTags = false, nonces = 0;
  const props = new Map([['NFC_MODE', 'ISOLATED_TEST'], ['NFC_ADMIN_KEY', 'a3'.repeat(32)], ['NFC_TEST_TAGS', JSON.stringify({T01: {enabled: true}})]]);
  const context = vm.createContext({
    Session: {getActiveUser: () => ({getEmail: () => active}), getEffectiveUser: () => ({getEmail: () => 'owner@example.invalid'})},
    PropertiesService: {getScriptProperties: () => ({getProperty: key => props.get(key), setProperty(key, value) {
      assert.equal(locked, true); writes++;
      if (key === 'NFC_TEST_TAGS' && failTags) {failTags = false; throw Error('INTERRUPTED');}
      props.set(key, value);
    }})},
    LockService: {getScriptLock: () => ({tryLock() {if (busy) return false; assert.equal(locked, false); locked = true; return true;}, releaseLock() {assert.equal(locked, true); locked = false;}})},
    Utilities: {getUuid: () => {nonces++; return crypto.randomUUID();}, newBlob: text => ({getBytes: () => [...Buffer.from(text)]}),
      computeHmacSha256Signature: (data, key) => [...crypto.createHmac('sha256', Buffer.from(key)).update(Buffer.from(data)).digest()]},
    NfcCrypto: {bytes: hex => [...Buffer.from(hex, 'hex')], hex: bytes => Buffer.from(bytes).toString('hex')},
    nfcConfig_: () => {
      if (props.get('NFC_MODE') !== 'ISOLATED_TEST') throw Error('TEST_MODE_REQUIRED');
      return {environment: 'ISOLATED_TEST', adminKey: props.get('NFC_ADMIN_KEY')};
    },
    HtmlService: {createHtmlOutput: html => ({addMetaTag(name, content) {assert.equal(name, 'viewport'); assert.match(content, /width=device-width/); return html;}})}
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'protocol.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'server/card-setup.js'), 'utf8'), context);
  return {context, props, owner(value = 'owner@example.invalid') {active = value;}, setBusy(value) {busy = value;}, interruptTags() {failTags = true;}, stats() {return {locked, writes, nonces};}};
}
test('physical card secrets require the owner, remain private and are idempotently saved', () => {
  const h = harness();
  assert.equal(h.context.nfcOwnerCard01().code, 'OWNER_REQUIRED');
  h.owner('other@example.invalid'); assert.equal(h.context.nfcOwnerCard01().code, 'OWNER_REQUIRED');
  assert.equal(h.stats().writes, 0); h.owner();
  const first = h.context.nfcOwnerCard01(); assert.equal(first.ok, true);
  assert.equal(first.result.uid, '0432223A9B2390');
  assert.equal(first.result.environment, 'ISOLATED_TEST');
  assert.match(first.result.template, /#t=CARD01&e=\{picc\}&c=\{cmac\}$/);
  const keys = first.result.keys;
  for (const slot of [0, 1, 2]) {assert.match(keys[slot], /^[A-F0-9]{32}$/); assert.notEqual(keys[slot], '0'.repeat(32));}
  assert.equal(new Set(Object.values(keys)).size, 3);
  const tags = JSON.parse(h.props.get('NFC_TEST_TAGS'));
  assert.equal(tags.T01.enabled, true); assert.equal(tags.CARD01.metaKey, keys[2]); assert.equal(tags.CARD01.readKey, keys[1]);
  assert.equal(JSON.stringify(tags).includes(keys[0]), false);
  assert.deepEqual(h.context.nfcOwnerCard01().result, first.result); assert.equal(h.stats().nonces, 1);
  const shell = h.context.nfcCardSetupPage_();
  for (const key of Object.values(keys)) assert.equal(shell.includes(key), false);
  assert.equal(shell.includes('type="password"'), true);
  assert.equal(h.stats().locked, false);
});
test('interrupted tag setup recovers saved keys and conflicting configs fail closed', () => {
  const h = harness(); h.owner(); h.interruptTags();
  assert.equal(h.context.nfcOwnerCard01().code, 'TAG_SETUP_UNAVAILABLE');
  const saved = h.props.get('NFC_CARD_SETUP_CARD01'); assert.ok(saved);
  const next = h.context.nfcOwnerCard01(); assert.equal(next.ok, true);
  assert.equal(JSON.stringify(next.result.keys), JSON.stringify(JSON.parse(saved).keys)); assert.equal(h.stats().nonces, 1);
  const tags = JSON.parse(h.props.get('NFC_TEST_TAGS')); tags.CARD01.uid = '00000000000000'; h.props.set('NFC_TEST_TAGS', JSON.stringify(tags));
  assert.equal(h.context.nfcOwnerCard01().code, 'TAG_SETUP_UNAVAILABLE');
  assert.equal(JSON.parse(h.props.get('NFC_TEST_TAGS')).CARD01.uid, '00000000000000');
  h.setBusy(true); assert.equal(h.context.nfcOwnerCard01().code, 'BUSY');
  h.setBusy(false); h.props.set('NFC_MODE', 'PRODUCTION');
  assert.equal(h.context.nfcOwnerCard01().code, 'TAG_SETUP_UNAVAILABLE');
  assert.equal(h.stats().locked, false);
});

test('direct owner page issues phone codes and retries interrupted requests with the same ID', async () => {
  const h = harness(), html = h.context.nfcCardSetupPage_();
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map(match => match[1]);
  const nodes = Object.fromEntries(ids.map(id => [id, {id, value: '', hidden: ['phoneSetup','settings'].includes(id), disabled: false, textContent: ''}]));
  const calls = []; let success, failure;
  const runner = {withSuccessHandler(callback) {success = callback; return this;}, withFailureHandler(callback) {failure = callback; return this;}, nfcOwnerIssueCode(id) {calls.push(id);}};
  const sandbox = vm.createContext({document: {getElementById: id => nodes[id], querySelectorAll: () => []}, crypto: crypto.webcrypto, google: {script: {run: runner}}});
  vm.runInContext(script, sandbox);
  nodes.issuePhone.onclick(); assert.match(calls[0], /^[a-f0-9]{32}$/); assert.equal(nodes.issuePhone.disabled, true);
  failure(); assert.equal(nodes.issuePhone.disabled, false);
  nodes.issuePhone.onclick(); assert.equal(calls[1], calls[0]);
  success({ok: false, code: 'OWNER_REQUIRED'}); assert.equal(nodes.phoneSetup.hidden, true); assert.equal(nodes.phoneCode.value, '');
  nodes.issuePhone.onclick(); assert.equal(calls[2], calls[0]);
  success({ok: true, result: {code: 'a'.repeat(64)}});
  assert.equal(nodes.phoneSetup.hidden, false); assert.equal(nodes.phoneCode.value.length, 64);
  assert.equal(nodes.codeStatus.textContent.includes('有效 10 分鐘'), true);
  nodes.issuePhone.onclick(); assert.notEqual(calls[3], calls[0]);
});
