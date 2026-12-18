'use strict';
(function () {
  const $ = id => document.getElementById(id);
  const messages = {
    AUTH_REQUIRED: '服務未接受這份手機登記。請讓管理者核對下方識別尾碼，先不要重登。',
    EMPLOYEE_DISABLED: '服務目前未開放這位員工，請管理者核對名單。',
    REQUEST_EXPIRED: '手機與服務時間差異過大，請確認手機自動設定日期與時間。',
    FEATURE_DISABLED: 'NFC 備援服務目前未開放。',
    SERVICE_UNAVAILABLE: '服務暫時無法回覆，請稍後再檢查。'
  };
  $('check').addEventListener('click', async () => {
    if ($('check').disabled) return;
    $('check').disabled = true;
    $('result').textContent = '';
    $('status').textContent = '正在讀取這個瀏覽器的手機登記……';
    const lines = ['檢查版本：20261218-check1'];
    try {
      // Read the existing non-exportable credential; never replace or reveal it.
      const credential = await NfcAuth.load();
      if (!credential) {
        lines.push('本機登記：找不到', '這個瀏覽器未讀到登記資料，請確認與登記時使用相同的 Safari 與瀏覽模式。');
        $('status').textContent = '這個瀏覽器找不到手機登記。';
        return;
      }
      if (!/^[A-Za-z0-9_-]{16,80}$/.test(credential.deviceId || '')) throw Error('LOCAL_CREDENTIAL_INVALID');
      lines.push('本機登記：已讀到', '手機識別尾碼：' + credential.deviceId.slice(-8));
      const key = credential.key;
      if (!key || key.type !== 'secret' || key.algorithm?.name !== 'HMAC' || key.algorithm?.hash?.name !== 'SHA-256' || !key.usages?.includes('sign') || key.extractable !== false) {
        throw Error('LOCAL_CREDENTIAL_INVALID');
      }
      lines.push('本機簽章金鑰：可使用');
      $('status').textContent = '正在向正式服務核對手機身分……';
      // PROFILE is read-only. Do not enroll, claim a scan, or create a punch.
      const rpc = NfcTransport(window.NFC_TEST_ENDPOINT);
      const reply = await rpc(await NfcAuth.signed(credential, 'PROFILE', {}));
      if (reply?.ok && reply.result) {
        lines.push('服務驗證：成功', '姓名：' + reply.result.name, '公司：' + reply.result.company);
        $('status').textContent = '這份手機登記可正常使用。請重新感應公司 NFC 卡。';
      } else {
        const code = reply?.code;
        lines.push('服務驗證：未通過', '檢查代碼：' + (Object.hasOwn(messages, code) ? code : 'SERVICE_UNAVAILABLE'));
        $('status').textContent = messages[code] || messages.SERVICE_UNAVAILABLE;
      }
    } catch (error) {
      lines.push('檢查尚未完成');
      $('status').textContent = error?.message === 'LOCAL_CREDENTIAL_INVALID'
        ? '本機登記資料無法使用。請把結果畫面提供給管理者，先不要重登。'
        : '目前無法完成檢查。請確認網路後再按一次；若仍失敗，請提供結果畫面。';
    } finally {
      $('result').textContent = lines.join('\n');
      $('check').disabled = false;
    }
  });
})();
