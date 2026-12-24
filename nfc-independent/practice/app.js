'use strict';
(async function () {
  if(window.NFC_REHEARSAL_REDIRECTING===true)return;
  document.getElementById('exitPractice').addEventListener('click',()=>{NfcRehearsal.clear();location.replace('../');});
  document.getElementById('startPractice').addEventListener('click',()=>{try{NfcRehearsal.start();location.reload();}catch(error){document.getElementById('status').textContent=error.message;}});
  const rehearsal=NfcRehearsal.active();
  if(!rehearsal){document.getElementById('status').textContent='請按「開始加速測試」。這次操作只進測試副本。';return;}
  document.getElementById('practiceGate').hidden=true;
  setTimeout(()=>{NfcRehearsal.clear();location.replace('../');},Math.max(1,rehearsal.until-Date.now()));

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
    FEATURE_DISABLED: 'NFC 備援尚未開放，請洽管理者。',
    SITE_ASSIGNMENT_REQUIRED: '這張卡的公司地點設定待管理者確認。',
    SERVICE_UNAVAILABLE: '打卡服務目前無法回覆，請稍後查核。'
  };
  let rpc, credential, profile, grant, pending, busy = false;
  let enrollment;
  let queuedProof;
  const round2Key='yc-nfc-speed-round2-enroll-until';
  function readScan() {
    const initial=!window.NFC_SPEED_SCAN_SEEN;window.NFC_SPEED_SCAN_SEEN=true;
    const params = new URLSearchParams(location.hash.slice(1));
    history.replaceState(null, '', location.pathname);
    if (!params.has('t')) return null;
    window.NfcSpeedTiming?.scan(initial);
    return {tagId: params.get('t'), e: params.get('e'), c: params.get('c')};
  }
  let proof = readScan();
  function show(message) { $('status').textContent = message; $('status').scrollIntoView?.({behavior:'smooth',block:'nearest'}); }
  function errorMessage(result) { return messages[result?.code] || '服務尚未完成確認，請稍後重試。'; }
  function render() {
    $('enroll').hidden = !!profile || !!credential && (busy || !!pending);
    $('clock').hidden = !profile && !pending;
    $('register').disabled = busy || !rpc;
    $('lookup').hidden = !pending;
    $('lookup').disabled = busy;
    $('nextTest').hidden = !profile || profile.employeeId!=='NFC_SPEED_TESTER' || !grant || profile.allowed.length!==0;
    $('nextTest').disabled = busy || !!pending;
    if (!profile) {for (const button of document.querySelectorAll('.punch')) button.disabled = true; return;}
    $('name').textContent = profile.name;
    $('company').textContent = profile.company;
    $('date').textContent = profile.date.replaceAll('-', '/');
    $('shiftLabel').hidden = $('shift').hidden = !profile.shiftEligible;
    if (profile.todayShift) $('shift').value = profile.todayShift;
    $('shift').disabled = !!profile.todayShift || busy || !!pending;
    for (const button of document.querySelectorAll('.punch')) {
      button.disabled = busy || !grant || !!pending || !profile.allowed.includes(button.dataset.type);
    }
    if([...document.querySelectorAll('.punch')].some(button=>!button.disabled))window.NfcSpeedTiming?.ready();
    else if(!busy&&grant&&!pending&&profile.allowed.length===0)window.NfcSpeedTiming?.unavailable();
  }
  async function operation(fn) {
    if (busy) return;
    busy = true; render();
    try { await fn(); }
    catch (error) { show(error.message); }
    finally {
      busy = false;
      let verifyQueued = false;
      if (!pending && queuedProof) {
        proof = Date.now() - queuedProof.receivedAt <= 120000 ? queuedProof.value : null;
        queuedProof = null;
        grant = null;
        verifyQueued = !!proof;
        if (!proof) show('新的感應資料已逾時，請重新感應卡片。');
      }
      render();
      if (verifyQueued && credential && rpc) await operation(verifyScan);
    }
  }
  async function call(operation, args, requestId, identity = credential) {
    if (!rpc) throw Error('測試服務尚未設定。');
    window.NfcSpeedTiming?.request(operation);
    try {
      const reply=await rpc(await NfcAuth.signed(identity, operation, args, requestId));
      window.NfcSpeedTiming?.reply(operation,reply?.testTiming);
      if(operation==='PUNCH'&&!reply?.ok)window.NfcSpeedTiming?.unresolved();
      return reply;
    } catch(error) {if(operation==='PUNCH')window.NfcSpeedTiming?.unresolved();throw error;}
  }
  async function refresh() {
    const result = await call(grant ? 'PROFILE' : 'IDENTITY', {});
    if (!result.ok) {
      if (['AUTH_REQUIRED','EMPLOYEE_DISABLED'].includes(result.code)) profile = null;
      show(errorMessage(result));
      return false;
    }
    profile = result.result;
    return true;
  }
  function applyGrant(value) {
    const next = value?.profile;
    const allowedTypes = ['上班','下班','中途離開','返回'];
    if (!next || typeof next.employeeId !== 'string' || typeof next.company !== 'string' || !next.company ||
        profile && (next.employeeId !== profile.employeeId || next.company !== profile.company) ||
        next.date !== value.date || !/^\d{4}-\d{2}-\d{2}$/.test(next.date || '') ||
        !/^[A-Za-z0-9_-]{16,80}$/.test(value.grantId || '') || !Array.isArray(next.allowed) || next.allowed.some(type=>!allowedTypes.includes(type))) {
      throw Error('感應回覆仍待確認，請查核原本那一筆。');
    }
    profile = next; grant = value;
  }
  function remember() {
    if (pending) sessionStorage.setItem('yc-nfc-speed-rehearsal-pending', JSON.stringify(pending));
    else sessionStorage.removeItem('yc-nfc-speed-rehearsal-pending');
  }
  async function success(result) {
    if (!result?.requestId || result.requestId !== pending?.requestId || result.employeeId !== profile?.employeeId || result.source !== 'NFC') {
      show('回覆仍待確認，請查原本那一筆。'); return;
    }
    window.NfcSpeedTiming?.saved(result.exportProjection);
    grant = null; proof = null;
    if (result.exportProjection !== 'PENDING') pending = null;
    remember();
    const note = result.exportProjection === 'PENDING' ? '\n打卡已保存，雲端出勤表顯示待更新。請按下方按鈕查核原單。' : '';
    show('已保存測試打卡\n' + result.date + ' ' + result.time + '　' + (result.type === '返回' ? '中途返回' : result.type) + note);
    $('lookup').textContent = result.exportProjection === 'PENDING' ? '查核原單並更新出勤表' : '查核原本那一筆';
    // The verified PUNCH/LOOKUP receipt is already authoritative. A consumed
    // grant cannot enable another punch. The next scan performs fresh CLAIM
    // authentication and policy checks; no second IDENTITY request is needed.
  }
  $('nextTest').addEventListener('click',()=>{
    if(busy||pending||!grant||!profile||profile.employeeId!=='NFC_SPEED_TESTER'||profile.allowed.length!==0)return;
    localStorage.setItem(round2Key,String(Date.now()+20*60000));
    credential=null;profile=null;grant=null;proof=null;queuedProof=null;enrollment=null;
    render();show('請開啟下方演練發碼頁，按「產生第2輪測試設定碼」，複製後回來貼上登記。第1輪紀錄保留。');
  });
  $('register').addEventListener('click', () => operation(async () => {
    const code = $('code').value.trim();
    document.activeElement?.blur?.();
    if (!/^[a-f0-9]{64}$/i.test(code)) throw Error('請貼上管理者提供的完整設定碼。');
    if (!enrollment) {
      const keyHex = NfcAuth.random(32);
      credential = {deviceId: NfcAuth.random(24), key: await NfcAuth.importKey(keyHex)};
      // Save the non-exportable key before submitting so a lost reply remains recoverable.
      await NfcAuth.save(credential);
      localStorage.removeItem(round2Key);
      enrollment = {requestId: 'V2_NFC_' + NfcAuth.random(16), args: {code, keyHex}};
    }
    show('正在登記手機……');
    const result = await call('ENROLL', enrollment.args, enrollment.requestId);
    if (!result.ok) {
      if (!['RESULT_UNKNOWN', 'SERVICE_UNAVAILABLE'].includes(result.code)) enrollment = null;
      show(errorMessage(result)); return;
    }
    enrollment = null; $('code').value = '';
    proof = null;
    if (await refresh()) show('手機已登記，請重新感應公司 NFC 卡。');
  }));
  async function verifyScan() {
    if (!credential || !proof || pending) return;
    window.NfcSpeedTiming?.begin();
    grant = null;
    const original = {requestId: 'V2_NFC_' + NfcAuth.random(16), operation: 'CLAIM', args: {...proof}};
    pending = original; remember();
    show('正在確認手機身分、驗證感應及取得打卡狀態……');
    const result = await call('CLAIM', original.args, original.requestId);
    if (result.ok) {
      applyGrant(result.result); pending = null; proof = null; remember();
      show(profile.allowed.length?'感應已驗證，請選擇測試打卡。':'今天已完成測試下班，沒有可用的打卡類型。');
      return;
    }
    const uncertain = ['RESULT_UNKNOWN','SERVICE_UNAVAILABLE'].includes(result.code);
    if (!uncertain) {pending = null; proof = null; remember();}
    if (['AUTH_REQUIRED','EMPLOYEE_DISABLED'].includes(result.code)) profile = null;
    else if (!profile) {try {await refresh();} catch (_) {}}
    show(errorMessage(result));
  }
  for (const button of document.querySelectorAll('.punch')) button.addEventListener('click', () => operation(async () => {
    if (!grant || pending || !profile) return;
    const args = {grantId: grant.grantId, type: button.dataset.type, expectedDate: profile.date};
    if (profile.shiftEligible && $('shift').value) args.shiftCode = $('shift').value;
    if (profile.shiftEligible && !args.shiftCode) throw Error(messages.SHIFT_REQUIRED);
    window.NfcSpeedTiming?.punchBegin();
    pending = {requestId: 'V2_NFC_' + NfcAuth.random(16), operation: 'PUNCH', args}; remember();
    show('正在確認打卡；多人同時使用時請稍候，完成前不要關閉頁面或重複按鈕。');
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
      else if (result.ok) {applyGrant(result.result); pending = null; remember(); show('已查到原本的感應驗證，請選擇打卡。');}
      else show(errorMessage(result));
      retryOriginal = false; $('lookup').textContent = '查核原本那一筆';
      return;
    }
    const result = await call('LOOKUP', {requestId: pending.requestId});
    if (result.ok && result.result.eventKind === 'PUNCH') await success(result.result);
    else if (result.ok && result.result.eventKind === 'CLAIM') {applyGrant(result.result); pending = null; remember(); show('已查到原本的感應驗證，請選擇打卡。');}
    else if (result.code === 'NOT_FOUND') { retryOriginal = true; $('lookup').textContent = '同筆重試'; show('尚未查到保存紀錄，可按「同筆重試」送出原請求。'); }
    else show(errorMessage(result));
  }));
  $('ownerLink').href = window.NFC_OWNER_URL || '#';
  try {
    rpc = NfcTransport(window.NFC_TEST_ENDPOINT);
    const round2Until=Number(localStorage.getItem(round2Key)||0),now=Date.now();
    const choosingRound2=Number.isSafeInteger(round2Until)&&round2Until>now&&round2Until<=now+20*60000;
    if(!choosingRound2)localStorage.removeItem(round2Key);
    credential = choosingRound2 ? null : await NfcAuth.load();
    const old = sessionStorage.getItem('yc-nfc-speed-rehearsal-pending');
    if (old) pending = JSON.parse(old);
    if (pending && proof) {queuedProof = {value: proof, receivedAt: Date.now()}; proof = null;}
    if (credential && !pending && proof) await operation(verifyScan);
    else if (credential && await refresh()) show(pending ? '有一筆結果待確認，請先查核。' : '請感應公司 NFC 卡。');
    else if (!credential) show(choosingRound2?'請用演練發碼頁的「第2輪測試設定碼」完成登記；第1輪紀錄保留。':'請先完成這支手機的登記。');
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
    operation(async () => {
      proof = queuedProof.value; queuedProof = null;
      if (credential) await verifyScan();
      else show('請先完成這支手機的登記。');
    });
  });
})();
