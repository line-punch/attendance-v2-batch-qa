'use strict';
var NfcRecordEvidence = (function () {
  const id = /^[A-Za-z0-9_-]{16,80}$/;
  function valid(row) {
    const proof = row && row.nfc;
    return !!row && row.kind === 'CLOCK' && row.source === 'NFC' && /^V2_NFC_[a-f0-9]{32}$/.test(row.requestId || '') &&
      row.distanceMeters === null && row.accuracyMeters === null && !!proof &&
      /^[A-Za-z0-9_-]{1,50}$/.test(proof.tagId || '') && Number.isInteger(proof.counter) && proof.counter >= 0 && proof.counter <= 0xffffff &&
      id.test(proof.grantId || '') && id.test(proof.deviceId || '') && /^[a-f0-9]{64}$/.test(proof.fingerprint || '') && Number.isSafeInteger(proof.createdAt);
  }
  function event(row) {
    if (!valid(row)) throw Error('NFC_RECORD_INVALID');
    const {nfc, ...clock} = row;
    return {id: row.requestId, kind: 'PUNCH', owner: nfc.deviceId, fingerprint: nfc.fingerprint, createdAt: nfc.createdAt,
      data: {deviceId: nfc.deviceId, grantId: nfc.grantId, row: clock}};
  }
  return {valid, event};
})();
if (typeof module !== 'undefined') module.exports = NfcRecordEvidence;
