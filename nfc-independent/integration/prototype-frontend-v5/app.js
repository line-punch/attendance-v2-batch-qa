'use strict';
(async function () {
  const $ = id => document.getElementById(id);
  const messages = {
    AUTH_REQUIRED: '這支手機需要重新登記，請找管理者協助。',
    EMPLOYEE_DISABLED: '這位員工目前停用，請找管理者確認。',
    ENROLL_INVALID: '設定碼已失效或已使用，請找管理者重新產生。',
    REQUEST_EXPIRED: '手機時間與服務時間差異過大，請確認手機自動設定日期與時間。',
    TAG_INVALID: '卡片動態驗證未通過，請確認卡片設定。',
    TAG_REPLAY: '這次感應已經使用，請重新感應卡片。',
    SITE_NOT_PERMITTED: '這個感應地點尚未開放給你使用。',
    SCAN_REQUIRED: '這次感應已逾時或已使用，請重新感應。',
    CLOCK_DAY_CHANGED: '日期已變更，請重新感應卡片。',
    CLOCK_DAY_CLOSED: '今天已完成下班打卡。',
    CLOCK_ALREADY_STARTED: '今天已經有上班紀錄。',
    CLOCK_START_REQUIRED: '目前缺少上班紀錄，請先確認上班或補打卡申請。',
    CLOCK_LEAVE_REQUIRED: '目前沒有中途離開紀錄。',
    CLOCK_RETURN_REQUIRED: '請先完成中途返回。',
    CLOCK_ORDER_INVALID: '打卡時間順序有異常，請找管理者確認。',
    SAME_MINUTE: '同一分鐘已有打卡，請稍後再試。',
    SHIFT_REQUIRED: '請先選擇上班班別。',
    SHIFT_MISMATCH: '請沿用今天上班的班別。',
    REQUEST_CONFLICT: '原請求內容不一致，請找管理者確認。',
    NOT_FOUND: '尚未查到原請求，可以按同筆重試。',
    RESULT_UNKNOWN: '結果尚待查核，請查原本那一筆。',
    SERVICE_UNAVAILABLE: '打卡服務目前無法回覆，請稍後查核。'
  };
  let rpc, credential, profile, grant, pending, busy = false;
  let adminCredential, enrollment;
  let issuedCode;
  let queuedProof;
  function readScan() {
    const params = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname);
    if (!params.has('t')) return null;
    return {tagId: params.get('t'), e: params.get('e'), c: params.get('c')};
  }
  let proof = readScan();
  function show(message) { $('status').textContent = message; }
  function errorMessage(result) { return messages[result?.code] || '服務尚未完成確認，請稍後重試。'; }
  function render() {
    $('enroll').hidden = !!profile;
    $('clock').hidden = !profile;
    $('register').disabled = busy || !rpc;
    $('ownerIssue').disabled = busy || !rpc;
    $('useIssued').disabled = busy;
    $('scan').disabled = busy || !proof || !!pending || !rpc;
    $('lookup').hidden = !pending;
    $('lookup').disabled = busy;
    if (!profile) return;
    $('name').textContent = profile.name;
    $('date').textContent = profile.date.replaceAll('-', '/');
    $('shiftLabel').hidden = $('shift').hidden = !profile.shiftEligible;
    if (profile.todayShift) $('shift').value = profile.todayShift;
    $('shift').disabled = !!profile.todayShift || busy || !!pending;
    for (const button of document.querySelectorAll('.punch')) {
      button.disabled = busy || !grant || !!pending || !profile.allowed.includes(button.dataset.type);
    }
  }
  async function operation(fn) {
    if (busy) return;
    busy = true; render();
    try { await fn(); }
    catch (error) { show(error.message); }
    finally {
      busy = false;
      if (!pending && queuedProof) {
        proof = Date.now() - queuedProof.receivedAt <= 120000 ? queuedProof.value : null;
        queuedProof = null;
        grant = null;
        show(proof ? '已讀到新的感應資料，請按「確認這次感應」。' : '新的感應資料已逾時，請重新感應卡片。');
      }
      render();
    }
  }
  async function call(operation, args, requestId, identity = credential) {
    if (!rpc) throw Error('測試服務尚未設定。');
    return rpc(await NfcAuth.signed(identity, operation, args, requestId));
  }
  async function refresh() {
    const result = await call('PROFILE', {});
    if (!result.ok) {
      profile = null;
      show(errorMessage(result));
      return false;
    }
    profile = result.result;
    return true;
  }
  function remember() {
    if (pending) sessionStorage.setItem('yc-nfc-pending', JSON.stringify(pending));
    else sessionStorage.removeItem('yc-nfc-pending');
  }
  async function success(result) {
    if (!result?.requestId || result.requestId !== pending?.requestId || result.employeeId !== profile?.employeeId || result.source !== 'NFC') {
      show('回覆仍待確認，請查原本那一筆。'); return;
    }
    pending = null; grant = null; proof = null; remember();
    await refresh();
    show('已保存測試打卡\n' + result.date + ' ' + result.time + '　' + (result.type === '返回' ? '中途返回' : result.type));
    $('lookup').textContent = '查核原本那一筆';
  }
  $('register').addEventListener('click', () => operation(async () => {
    const code = $('code').value.trim();
    if (!/^[a-f0-9]{64}$/i.test(code)) throw Error('請貼上管理者提供的完整設定碼。');
    if (!enrollment) {
      const keyHex = NfcAuth.random(32);
      credential = {deviceId: NfcAuth.random(24), key: await NfcAuth.importKey(keyHex)};
      // Save the non-exportable key before submitting so a lost reply remains recoverable.
      await NfcAuth.save(credential);
      enrollment = {requestId: NfcAuth.random(16), args: {code, keyHex}};
    }
    show('正在登記手機……');
    const result = await call('ENROLL', enrollment.args, enrollment.requestId);
    if (!result.ok) {
      if (!['RESULT_UNKNOWN', 'SERVICE_UNAVAILABLE'].includes(result.code)) enrollment = null;
      show(errorMessage(result)); return;
    }
    enrollment = null; $('code').value = '';
    if (await refresh()) show(proof ? '手機已登記。請確認這次感應。' : '手機已登記，請重新感應公司 NFC 卡。');
  }));
  $('scan').addEventListener('click', () => operation(async () => {
    if (!proof) throw Error('請先感應卡片。');
    const original = {requestId: NfcAuth.random(16), operation: 'CLAIM', args: {...proof}};
    pending = original; remember();
    show('正在驗證這次感應……');
    const result = await call('CLAIM', original.args, original.requestId);
    if (result.ok) { grant = result.result; pending = null; remember(); show('感應已驗證，請選擇打卡。'); }
    else if (result.code === 'RESULT_UNKNOWN' || result.code === 'SERVICE_UNAVAILABLE') show(errorMessage(result));
    else { pending = null; remember(); show(errorMessage(result)); }
  }));
  for (const button of document.querySelectorAll('.punch')) button.addEventListener('click', () => operation(async () => {
    if (!grant || pending || !profile) return;
    const args = {grantId: grant.grantId, type: button.dataset.type, expectedDate: profile.date};
    if (profile.shiftEligible && $('shift').value) args.shiftCode = $('shift').value;
    if (profile.shiftEligible && !args.shiftCode) throw Error(messages.SHIFT_REQUIRED);
    pending = {requestId: NfcAuth.random(16), operation: 'PUNCH', args}; remember();
    show('正在確認打卡，請稍候……');
    const result = await call('PUNCH', args, pending.requestId);
    if (result.ok) await success(result.result);
    else if (['RESULT_UNKNOWN', 'SERVICE_UNAVAILABLE'].includes(result.code)) show(errorMessage(result));
    else {pending = null; remember(); await refresh(); show(errorMessage(result));}
  }));
  let retryOriginal = false;
  $('lookup').addEventListener('click', () => operation(async () => {
    if (!pending) return;
    if (retryOriginal) {
      const result = await call(pending.operation, pending.args, pending.requestId);
      if (result.ok && pending.operation === 'PUNCH') await success(result.result);
      else if (result.ok) {grant = result.result; pending = null; remember(); show('已查到原本的感應驗證，請選擇打卡。');}
      else show(errorMessage(result));
      retryOriginal = false; $('lookup').textContent = '查核原本那一筆';
      return;
    }
    const result = await call('LOOKUP', {requestId: pending.requestId});
    if (result.ok && result.result.eventKind === 'PUNCH') await success(result.result);
    else if (result.ok && result.result.eventKind === 'CLAIM') {grant = result.result; pending = null; remember(); show('已查到原本的感應驗證，請選擇打卡。');}
    else if (result.code === 'NOT_FOUND') { retryOriginal = true; $('lookup').textContent = '同筆重試'; show('尚未查到保存紀錄，可按「同筆重試」送出原請求。'); }
    else show(errorMessage(result));
  }));
  $('generate').addEventListener('click', () => {
    $('adminKey').value = NfcAuth.random(32);
    adminCredential = null;
    show('初始管理金鑰已產生，請由管理者完成測試服務設定。');
  });
  $('ownerIssue').addEventListener('click', () => operation(async () => {
    if (!rpc) throw Error('測試服務尚未設定。');
    show('正在確認管理者身分並產生設定碼……');
    const result = await rpc({operation: 'OWNER_ISSUE', requestId: NfcAuth.random(16)});
    if (!result.ok) throw Error(result.code === 'OWNER_REQUIRED' ? '請由詠晨 Google 帳號的管理者產生設定碼。員工日常打卡使用手機憑證。' : errorMessage(result));
    issuedCode = result.result.code;
    $('issued').textContent = 'TEST001 設定碼，有效 10 分鐘\n' + issuedCode;
    $('useIssued').hidden = false;
    show('已產生一次性測試設定碼。');
  }));
  $('useIssued').addEventListener('click', () => {
    if (!issuedCode || busy) return;
    $('code').value = issuedCode;
    $('issued').textContent = '';
    $('useIssued').hidden = true;
    issuedCode = null;
    $('register').click();
  });
  async function admin() {
    const value = $('adminKey').value.trim();
    if (value) {
      if (!/^[a-f0-9]{64}$/i.test(value)) throw Error('管理金鑰格式不完整。');
      adminCredential = {deviceId: 'NFC_TEST_ADMIN_20261217', key: await NfcAuth.importKey(value)};
      $('adminKey').value = '';
    }
    if (!adminCredential) throw Error('請先輸入測試管理金鑰。');
    return adminCredential;
  }
  $('issue').addEventListener('click', () => operation(async () => {
    const identity = await admin(), code = NfcAuth.random(32);
    const result = await call('ISSUE', {employeeId: 'TEST001', codeHash: await NfcAuth.sha256(code)}, undefined, identity);
    if (!result.ok) throw Error(errorMessage(result));
    $('issued').textContent = 'TEST001 設定碼，有效 10 分鐘\n' + code;
    show('已產生一次性測試設定碼。');
  }));
  $('devices').addEventListener('click', () => operation(async () => {
    const result = await call('DEVICES', {}, undefined, await admin());
    if (!result.ok) throw Error(errorMessage(result));
    $('deviceList').replaceChildren();
    for (const device of result.result) {
      const item = document.createElement('p');
      item.textContent = device.employeeId + ' · ' + (device.active ? '啟用' : '停用') + '\n' + device.deviceId;
      const revoke = document.createElement('button'); revoke.textContent = '撤銷這支手機'; revoke.disabled = !device.active;
      revoke.addEventListener('click', () => operation(async () => {
        const saved = await call('REVOKE', {deviceId: device.deviceId}, undefined, await admin());
        if (!saved.ok) throw Error(errorMessage(saved));
        revoke.disabled = true; show('已撤銷這支手機的測試憑證。');
      }));
      item.append(revoke); $('deviceList').append(item);
    }
  }));
  try {
    credential = await NfcAuth.load();
    const old = sessionStorage.getItem('yc-nfc-pending');
    if (old) pending = JSON.parse(old);
    rpc = NfcTransport(window.NFC_TEST_ENDPOINT);
    if (credential && await refresh()) show(pending ? '有一筆結果待確認，請先查核。' : proof ? '已讀到感應資料，請按「確認這次感應」。' : '請感應公司 NFC 卡。');
    else if (!credential) show('請先完成這支手機的測試登記。');
  } catch (error) { show(error.message); }
  render();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && credential && rpc && !busy) operation(async () => {
      const oldDate = profile?.date;
      await refresh();
      if (oldDate && profile?.date !== oldDate) {grant = null; proof = null; show('日期已變更，請重新感應卡片。');}
    });
  });
  window.addEventListener('hashchange', () => {
    const incoming = readScan();
    if (!incoming) return;
    queuedProof = {value: incoming, receivedAt: Date.now()};
    if (pending) {show('已讀到新的感應資料，請先查核上一筆結果。'); return;}
    if (busy) return;
    operation(async () => {if (credential) await refresh();});
  });
})();
