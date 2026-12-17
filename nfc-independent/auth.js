'use strict';
window.NfcAuth = (function () {
  const encoder = new TextEncoder();
  const hex = bytes => Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
  const random = size => hex(crypto.getRandomValues(new Uint8Array(size)));
  async function database() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open('yc-nfc-independent-test', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('credentials');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(Error('無法保存手機登記資料，請使用一般瀏覽模式。'));
    });
  }
  async function entry(action, value) {
    const db = await database();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = db.transaction('credentials', action === 'get' ? 'readonly' : 'readwrite');
        const store = transaction.objectStore('credentials');
        const request = action === 'get' ? store.get('device') : store.put(value, 'device');
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error || Error('手機登記尚未保存。'));
      });
    } finally { db.close(); }
  }
  async function importKey(keyHex) {
    const bytes = new Uint8Array(keyHex.match(/../g).map(pair => parseInt(pair, 16)));
    return crypto.subtle.importKey('raw', bytes, {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
  }
  async function signed(credential, operation, args, requestId = random(16)) {
    const request = {v: 1, deviceId: credential.deviceId, requestId, operation, args, issuedAt: Date.now()};
    const message = JSON.stringify([1, request.deviceId, request.requestId, operation, args, request.issuedAt]);
    request.signature = hex(new Uint8Array(await crypto.subtle.sign('HMAC', credential.key, encoder.encode(message))));
    return request;
  }
  return {random, importKey, signed, load: () => entry('get'), save: credential => entry('put', credential),
    sha256: async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))))};
})();
