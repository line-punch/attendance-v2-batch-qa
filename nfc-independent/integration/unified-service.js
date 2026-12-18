// INTEGRATION CANDIDATE ONLY. Not included in the deployed test build.
'use strict';
var NfcUnifiedService = (function () {
  const idPattern = /^[A-Za-z0-9_-]{16,80}$/;
  const codePattern = /^[a-f0-9]{64}$/i;
  const signedOperations = ['IDENTITY', 'PROFILE', 'CLAIM', 'PUNCH', 'LOOKUP', 'ISSUE', 'REVOKE', 'DEVICES'];
  function fail(code) { const error = Error(code); error.code = code; throw error; }
  function fields(object, names) {
    if (!object || typeof object !== 'object' || Array.isArray(object) || Object.keys(object).some(key => !names.includes(key))) fail('INVALID_INPUT');
  }
  function canonical(request) {
    return NfcProtocol.canonical(request);
  }
  function fold(events) {
    const state = {devices: {}, codes: {}, grants: {}, counters: {}, requests: {}, clocks: []};
    for (const event of events) {
      if (!idPattern.test(event.id) || state.requests[event.id]) fail('JOURNAL_INVALID');
      state.requests[event.id] = event;
      const data = event.data;
      switch (event.kind) {
        case 'ISSUE': state.codes[data.codeHash] = {...data}; break;
        case 'ENROLL':
          if (!state.codes[data.codeHash] || state.codes[data.codeHash].used) fail('JOURNAL_INVALID');
          state.codes[data.codeHash].used = true;
          state.devices[data.deviceId] = {...data, active: true};
          break;
        case 'REVOKE':
          if (!state.devices[data.deviceId]) fail('JOURNAL_INVALID');
          state.devices[data.deviceId].active = false;
          break;
        case 'CLAIM':
          state.grants[event.id] = {...data, grantId: event.id};
          state.counters[data.tagId] = data.counter;
          break;
        case 'PUNCH':
          if (!state.grants[data.grantId] || state.grants[data.grantId].used) fail('JOURNAL_INVALID');
          state.grants[data.grantId].used = true;
          state.clocks.push(data.row);
          break;
        // Explicitly isolated test fixtures can represent existing GPS entries.
        case 'TEST_BASELINE': fail('JOURNAL_INVALID'); break;
        default: fail('JOURNAL_INVALID');
      }
    }
    return state;
  }
  function create({store, config, now, crypto}) {
    if (config.environment !== 'STAFF_NFC_CANDIDATE' || !Array.isArray(config.pilotEmployeeIds) || !config.pilotEmployeeIds.length || config.pilotEmployeeIds.some(id => /^TEST/.test(id) || !config.employees[id])) fail('PILOT_SCOPE_REQUIRED');
    function localTime(epoch) {
      const local = new Date(epoch + 8 * 3600000).toISOString();
      return {date: local.slice(0, 10), time: local.slice(11, 19), utcTime: new Date(epoch).toISOString()};
    }
    function receipt(event) {
      if (event.kind === 'PUNCH') return {requestId: event.id, ...event.data.row};
      if (event.kind === 'CLAIM') return {grantId: event.id, date: event.data.date, expiresAt: event.data.expiresAt, siteName: event.data.siteName};
      if (event.kind === 'ENROLL') return {deviceId: event.data.deviceId, employeeId: event.data.employeeId, expiresAt: event.data.expiresAt};
      return {requestId: event.id};
    }
    function run(request) {
      fields(request, ['v', 'deviceId', 'requestId', 'operation', 'args', 'issuedAt', 'signature']);
      if (request.v !== 1 || !idPattern.test(request.requestId || '') || !idPattern.test(request.deviceId || '')) fail('INVALID_INPUT');
      if (!Number.isSafeInteger(request.issuedAt) || Math.abs(now() - request.issuedAt) > 90000) fail('REQUEST_EXPIRED');
      const transaction = request.operation === 'IDENTITY' && store.identityRead ? store.identityRead : store.transaction;
      return transaction(events => {
        const state = fold(events), epoch = now(), clock = localTime(epoch);
        let device, employee;
        const admin = request.deviceId === config.adminId;
        if (request.operation === 'ENROLL') {
          fields(request.args, ['code', 'keyHex']);
          if (admin || !codePattern.test(request.args.code || '') || !codePattern.test(request.args.keyHex || '')) fail('ENROLL_INVALID');
          device = {keyHex: request.args.keyHex};
        } else {
          if (!signedOperations.includes(request.operation)) fail('OPERATION_DENIED');
          device = admin ? {keyHex: config.adminKey} : state.devices[request.deviceId];
          if (!admin && (!device || !device.active || device.expiresAt <= epoch)) fail('AUTH_REQUIRED');
        }
        if (!crypto.equal(crypto.hmac(device.keyHex, canonical(request)), request.signature)) fail('AUTH_REQUIRED');
        const isAdminOperation = ['ISSUE', 'REVOKE', 'DEVICES'].includes(request.operation);
        if (isAdminOperation !== admin) fail('OPERATION_DENIED');
        if (!admin && request.operation !== 'ENROLL') {
          employee = config.employees[device.employeeId];
          if (!employee || employee.active !== true || !config.pilotEmployeeIds.includes(device.employeeId)) fail('EMPLOYEE_DISABLED');
          if (device.company !== employee.company) fail('AUTH_REQUIRED');
        }
        const previous = state.requests[request.requestId];
        const message = [request.deviceId, request.operation, request.args];
        const fingerprint = crypto.sha256(NfcProtocol.stable(message));
        let claimProfile = null;
        function currentProfile() {
          const rows = store.clocksFor({...employee, employeeId: device.employeeId});
          const policy = NfcClockPolicy.policy(rows, clock.date, store.hasClockInRequest({...employee, employeeId: device.employeeId}, clock.date));
          return {employeeId: device.employeeId, name: employee.name, company: employee.company, date: clock.date, allowed: policy.allowed, shiftEligible: !!employee.shiftEligible, todayShift: policy.ins[0]?.shiftCode || null};
        }
        function authenticatedReceipt(event) {
          const value = receipt(event);
          return event.kind === 'CLAIM' ? {...value, profile: claimProfile || currentProfile()} : value;
        }
        if (previous) {
          const legacyFingerprint = crypto.sha256(JSON.stringify(message));
          if (previous.owner !== request.deviceId || ![fingerprint, legacyFingerprint].includes(previous.fingerprint)) fail('REQUEST_CONFLICT');
          return {ok: true, duplicate: true, result: authenticatedReceipt(previous)};
        }
        function append(kind, data) {
          const event = {id: request.requestId, kind, owner: request.deviceId, fingerprint, createdAt: epoch, data};
          store.append(event);
          return {ok: true, duplicate: false, result: authenticatedReceipt(event)};
        }
        const args = request.args;
        switch (request.operation) {
          case 'ISSUE': {
            fields(args, ['employeeId', 'codeHash']);
            const target = config.employees[args.employeeId];
            if (!target || !target.active || !config.pilotEmployeeIds.includes(args.employeeId) || !codePattern.test(args.codeHash || '') || state.codes[args.codeHash]) fail('ENROLL_INVALID');
            return append('ISSUE', {codeHash: args.codeHash, employeeId: args.employeeId, company:target.company, expiresAt: epoch + 600000});
          }
          case 'ENROLL': {
            const codeHash = crypto.sha256(args.code), code = state.codes[codeHash];
            if (!code || code.used || code.expiresAt <= epoch || state.devices[request.deviceId]) fail('ENROLL_INVALID');
            const target = config.employees[code.employeeId];
            if (!target || !target.active || !config.pilotEmployeeIds.includes(code.employeeId) || target.company !== code.company) fail('EMPLOYEE_DISABLED');
            return append('ENROLL', {codeHash, deviceId: request.deviceId, employeeId: code.employeeId, company:target.company, keyHex: args.keyHex, expiresAt: epoch + 30 * 86400000});
          }
          case 'DEVICES':
            fields(args, []);
            return {ok: true, result: Object.values(state.devices).map(value => ({deviceId: value.deviceId, employeeId: value.employeeId, active: value.active, expiresAt: value.expiresAt}))};
          case 'REVOKE':
            fields(args, ['deviceId']);
            if (!state.devices[args.deviceId]) fail('NOT_FOUND');
            return append('REVOKE', {deviceId: args.deviceId});
          case 'IDENTITY': {
            fields(args, []);
            return {ok: true, result: {employeeId: device.employeeId, name: employee.name, company: employee.company, date: clock.date, allowed: [], shiftEligible: !!employee.shiftEligible, todayShift: null, needsPolicy: true}};
          }
          case 'PROFILE': {
            fields(args, []);
            return {ok: true, result: currentProfile()};
          }
          case 'LOOKUP': {
            fields(args, ['requestId']);
            const original = state.requests[args.requestId];
            if (!original || original.owner !== request.deviceId) fail('NOT_FOUND');
            return {ok: true, result: {...authenticatedReceipt(original), eventKind: original.kind}};
          }
          case 'CLAIM': {
            fields(args, ['tagId', 'e', 'c']);
            const tag = config.tags[args.tagId];
            let site;try {site=NfcSharedSites.resolve({...employee,employeeId:device.employeeId},tag,config.sites);}catch(error){fail(error.message);}
            let verified;
            try { verified = NfcCrypto.verify(tag, args); } catch (_) { fail('TAG_INVALID'); }
            // Carry the last consumed prototype counter across the cutover;
            // moving to a new credential journal must not revive old links.
            const floor = Number.isInteger(tag.replayFloor) ? tag.replayFloor : -1;
            if (verified.counter <= Math.max(state.counters[args.tagId] ?? -1, floor)) fail('TAG_REPLAY');
            claimProfile = currentProfile();
            return append('CLAIM', {deviceId: request.deviceId, tagId: args.tagId, counter: verified.counter, siteCode:site.siteCode, siteName:site.siteName, company:employee.company, date: clock.date, expiresAt: epoch + 120000});
          }
          case 'PUNCH': {
            fields(args, ['grantId', 'type', 'expectedDate', 'shiftCode']);
            const grant = state.grants[args.grantId];
            if (!grant || grant.deviceId !== request.deviceId || grant.used || grant.expiresAt <= epoch) fail('SCAN_REQUIRED');
            if (args.expectedDate !== clock.date || grant.date !== clock.date) fail('CLOCK_DAY_CHANGED');
            const tag = config.tags[grant.tagId];
            let site;try {site=NfcSharedSites.resolve({...employee,employeeId:device.employeeId},tag,config.sites);}catch(error){fail(error.message);}
            if (grant.company !== employee.company || grant.siteCode !== site.siteCode) fail('SITE_NOT_PERMITTED');
            if (!/^V2_NFC_[a-f0-9]{32}$/.test(request.requestId)) fail('INVALID_INPUT');
            if (args.type === '上班' && employee.shiftEligible && config.shiftDrain) fail('SHIFT_ROLLOUT_PAUSED');
            const rows = store.clocksFor({...employee,employeeId:device.employeeId});
            const values = NfcClockPolicy.prepare({rows, now: clock, employee, hasClockInRequest: store.hasClockInRequest({...employee,employeeId:device.employeeId},clock.date), type: args.type, shiftCode: args.shiftCode});
            const row = {...values, requestId: request.requestId, kind: 'CLOCK', employeeId: device.employeeId, company: employee.company, ...clock, type: args.type, source: 'NFC', siteCode: site.siteCode, siteName: site.siteName, distanceMeters:null, accuracyMeters:null};
            return append('PUNCH', {deviceId: request.deviceId, grantId: args.grantId, row});
          }
          default: fail('OPERATION_DENIED');
        }
      });
    }
    return {handle(request) {
      try { return run(request); }
      catch (error) {
        const code = error.code || (NfcClockPolicy.errors.includes(error.message) ? error.message : 'RESULT_UNKNOWN');
        return {ok: false, code};
      }
    }};
  }
  return {create, canonical, fold};
})();
if (typeof module !== 'undefined') module.exports = NfcUnifiedService;
