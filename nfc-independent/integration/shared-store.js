'use strict';
// One normalStore.transaction is the authority for GPS and NFC writes. The
// normal NFC clock row carries the grant consumption and original receipt.
// A second append is never needed to mark a successful punch as consumed.
var NfcSharedStore = (function () {
  function create({normalStore, journal, companyCompatible}) {
    let active = null, savedEvents = null;
    function requireActive() {if (!active) throw Error('LOCK_REQUIRED'); return active;}
    return {
      // Identity carries no attendance permissions or usable grant. Read only
      // the current credential journal; every CLAIM/PUNCH still takes the lock
      // and reconstructs every NFC original before checking replay/sequence.
      identityRead(callback) {
        return normalStore.read(() => {
          const events = journal.read();
          if (events.some(event => event.kind === 'PUNCH' || event.kind === 'TEST_BASELINE')) throw Error('NFC_JOURNAL_INVALID');
          return callback(events);
        });
      },
      transaction(callback) {
        if (active) throw Error('NESTED_TRANSACTION');
        return normalStore.transaction(tx => {
          active = tx;
          try {
            const records = (tx.nfcOriginals ? tx.nfcOriginals() : tx.originals()).filter(row => row.source === 'NFC').map(NfcRecordEvidence.event);
            savedEvents = journal.read();
            if (savedEvents.some(event => event.kind === 'PUNCH' || event.kind === 'TEST_BASELINE')) throw Error('NFC_JOURNAL_INVALID');
            const events = savedEvents.concat(records).map((event, index) => ({event,index})).sort((a,b) => a.event.createdAt-b.event.createdAt || a.index-b.index).map(item=>item.event);
            return callback(events);
          } finally {active = null; savedEvents = null;}
        });
      },
      clocksFor(employee) {
        const tx = requireActive(), displayed = tx.list(employee);
        const rows = tx.sequenceList ? tx.sequenceList(employee, displayed) : displayed;
        return rows.filter(row => row.employeeId === employee.employeeId && companyCompatible(employee,row));
      },
      hasClockInRequest(employee,date) {const tx = requireActive(); return !!tx.hasClockInRequest(employee,date);},
      append(event) {
        const tx = requireActive();
        if (event.kind !== 'PUNCH') {journal.append(event); savedEvents.push(event); return;}
        const grant = savedEvents.find(item => item.kind === 'CLAIM' && item.id === event.data.grantId);
        if (!grant || grant.data.deviceId !== event.owner) throw Error('NFC_GRANT_INVALID');
        const row = {...event.data.row, distanceMeters:null, accuracyMeters:null,
          nfc:{tagId:grant.data.tagId,counter:grant.data.counter,grantId:grant.id,deviceId:event.owner,fingerprint:event.fingerprint,createdAt:event.createdAt}};
        if (!NfcRecordEvidence.valid(row)) throw Error('NFC_RECORD_INVALID');
        tx.create(row);
      }
    };
  }
  return {create};
})();
if (typeof module !== 'undefined') module.exports = NfcSharedStore;
