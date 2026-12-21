'use strict';
window.NfcTransport = function (endpoint) {
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint)) throw Error('NFC 備援尚未開放，請洽管理者。');
  const channel = NfcAuth.random(24), pending = new Map();
  let bridge, bridgeOrigin;
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = '打卡服務連線';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('服務連線逾時，請重新開啟頁面。')), 30000);
    window.addEventListener('message', event => {
      if (!/^https:\/\/[a-z0-9-]+\.googleusercontent\.com$/.test(event.origin) || event.data?.channel !== channel) return;
      if (event.data.kind === 'NFC_READY' && !bridge) {
        bridge = event.source;
        bridgeOrigin = event.origin;
        clearTimeout(timer);
        window.NfcSpeedTiming?.mark('服務連線完成');
        resolve();
      }
      if (event.source !== bridge || event.origin !== bridgeOrigin || event.data.kind !== 'NFC_REPLY') return;
      const waiter = pending.get(event.data.id);
      if (!waiter) return;
      pending.delete(event.data.id);
      clearTimeout(waiter.timer);
      waiter.resolve(event.data.result);
    });
  });
  // A new phone can spend longer than the connection timeout on enrollment.
  ready.catch(() => {});
  frame.src = endpoint + '?speedBridge=1&channel=' + channel;
  document.body.append(frame);
  return async function (request) {
    await ready;
    return new Promise((resolve, reject) => {
      const id = NfcAuth.random(16);
      const timer = setTimeout(() => {pending.delete(id); reject(Error('服務回覆逾時，請查核原本那一筆。'));}, 30000);
      pending.set(id, {resolve, timer});
      bridge.postMessage({kind: 'NFC_CALL', channel, id, request}, bridgeOrigin);
    });
  };
};
