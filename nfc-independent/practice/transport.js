'use strict';
window.NfcTransport = function (endpoint) {
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint)) throw Error('NFC 備援尚未開放，請洽管理者。');
  const channel = NfcAuth.random(24), pending = new Map();
  let bridge, bridgeOrigin, started = false, directAllowed = true, resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => {resolveReady = resolve; rejectReady = reject;});
  ready.catch(() => {});
  const frame = document.createElement('iframe');
  frame.hidden = true; frame.title = '打卡服務連線';
  let connectionTimer;
  window.addEventListener('message', event => {
    if (!/^https:\/\/[a-z0-9-]+\.googleusercontent\.com$/.test(event.origin) || event.data?.channel !== channel) return;
    if (event.data.kind === 'NFC_READY' && !bridge) {
      bridge = event.source; bridgeOrigin = event.origin; clearTimeout(connectionTimer);
      window.NfcSpeedTiming?.mark('服務連線完成'); resolveReady();
    }
    if (event.source !== bridge || event.origin !== bridgeOrigin || event.data.kind !== 'NFC_REPLY') return;
    finish(event.data.id, event.data.result, 'bridge');
  });
  function startBridge() {
    if (started) return; started = true;
    connectionTimer = setTimeout(() => rejectReady(Error('服務連線逾時，請重新開啟頁面。')), 30000);
    frame.src = endpoint + '?speedBridge=1&channel=' + channel;
    document.body.append(frame);
  }
  function finish(id, result, route) {
    const waiter = pending.get(id); if (!waiter) return;
    if (['CLAIM','PUNCH'].includes(waiter.operation)) window.NfcSpeedTiming?.mark(waiter.operation+'回覆來源：'+(route === 'direct'?'直連':'橋接'));
    pending.delete(id); clearTimeout(waiter.timer); waiter.resolve(result);
    // Attendance is already durably saved and read back. Copying the separate
    // CLAIM log can finish afterwards; the ticket permits only that fixed task.
    const ticket = result?.ok && result?.testTiming?.mirrorTicket;
    if (typeof ticket === 'string' && /^[a-f0-9]{64}$/.test(ticket)) {
      ready.then(() => bridge.postMessage({kind:'NFC_MIRROR',channel,ticket},bridgeOrigin)).catch(() => {});
    }
  }
  async function viaBridge(id, request) {
    startBridge(); await ready;
    if (pending.has(id)) {
      if (['CLAIM','PUNCH'].includes(request?.operation)) window.NfcSpeedTiming?.mark(request.operation+'橋接送出');
      bridge.postMessage({kind: 'NFC_CALL', channel, id, request}, bridgeOrigin);
    }
  }
  return function (request) {
    const direct = directAllowed && typeof fetch === 'function' && ['CLAIM','PUNCH'].includes(request?.operation);
    const id = NfcAuth.random(16);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {pending.delete(id); reject(Error('服務回覆逾時，請查核原本那一筆。'));}, 85000);
      pending.set(id, {resolve, reject, timer, operation:request?.operation});
      if (direct) {
        // Signed payload and proof stay in the POST body. Network fallback
        // resends the exact original request, never creates another request ID.
        const body = new URLSearchParams({speedJson:'1', channel, id, request:JSON.stringify(request)});
        window.NfcSpeedTiming?.mark(request.operation+'直連送出');
        fetch(endpoint, {method:'POST', body, credentials:'omit', redirect:'follow'})
          .then(response => {window.NfcSpeedTiming?.mark(request.operation+'直連HTTP回覆');if (!response.ok) throw Error('HTTP'); return response.json();})
          .then(data => {if (data?.kind !== 'NFC_JSON_REPLY' || data.channel !== channel || data.id !== id || !data.result || typeof data.result.ok !== 'boolean') throw Error('INVALID_REPLY'); finish(id, data.result, 'direct');})
          .catch(error => {
            const reason = error?.message === 'HTTP' ? 'HTTP未成功' : error?.message === 'INVALID_REPLY' ? '回覆格式不符' : error?.name === 'SyntaxError' ? 'JSON解析未成功' : '連線或瀏覽器錯誤，原因待查';
            window.NfcSpeedTiming?.mark(request.operation+'改用橋接：' + reason);
            directAllowed = false; return viaBridge(id, request).catch(error => {const p=pending.get(id);if(p){pending.delete(id);clearTimeout(p.timer);p.reject(error);}});
          });
        startBridge();
      } else viaBridge(id, request).catch(error => {const p=pending.get(id);if(p){pending.delete(id);clearTimeout(p.timer);p.reject(error);}});
    });
  };
};
