'use strict';
var NfcService = (function () {
  const idPattern = /^[A-Za-z0-9_-]{16,80}$/;
  const codePattern = /^[a-f0-9]{64}$/i;
  const signedOperations = ['PROFILE', 'CLAIM', 'PUNCH', 'LOOKUP', 'ISSUE', 'REVOKE', 'DEVICES'];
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
        case 'TEST_BASELINE': state.clocks.push(data.row); break;
        default: fail('JOURNAL_INVALID');
      }
    }
    return state;
  }
  function create({store, config, now, crypto}) {
    if (config.environment !== 'ISOLATED_TEST' || Object.keys(config.employees).some(id => !/^TEST\d+$/.test(id))) fail('TEST_SCOPE_REQUIRED');
    function localTime(epoch) {
      const local = new Date(epoch + 8 * 3600000).toISOString();
      return {date: local.slice(0, 10), time: local.slice(11, 19), utcTime: new Date(epoch).toISOString()};
    }
    function receipt(event) {
      if (event.kind === 'PUNCH') return {requestId: event.id, ...event.data.row};
      if (event.kind === 'CLAIM') return {grantId: event.id, date: event.data.date, expiresAt: event.data.expiresAt, siteName: config.tags[event.data.tagId].siteName};
      if (event.kind === 'ENROLL') return {deviceId: event.data.deviceId, employeeId: event.data.employeeId, expiresAt: event.data.expiresAt};
      return {requestId: event.id};
    }
    function run(request) {
      fields(request, ['v', 'deviceId', 'requestId', 'operation', 'args', 'issuedAt', 'signature']);
      if (request.v !== 1 || !idPattern.test(request.requestId || '') || !idPattern.test(request.deviceId || '')) fail('INVALID_INPUT');
      if (!Number.isSafeInteger(request.issuedAt) || Math.abs(now() - request.issuedAt) > 90000) fail('REQUEST_EXPIRED');
      return store.transaction(events => {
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
          if (!employee || employee.active !== true) fail('EMPLOYEE_DISABLED');
        }
        const previous = state.requests[request.requestId];
        const message = [request.deviceId, request.operation, request.args];
        const fingerprint = crypto.sha256(NfcProtocol.stable(message));
        if (previous) {
          const legacyFingerprint = crypto.sha256(JSON.stringify(message));
          if (previous.owner !== request.deviceId || ![fingerprint, legacyFingerprint].includes(previous.fingerprint)) fail('REQUEST_CONFLICT');
          return {ok: true, duplicate: true, result: receipt(previous)};
        }
        function append(kind, data) {
          const event = {id: request.requestId, kind, owner: request.deviceId, fingerprint, createdAt: epoch, data};
          store.append(event);
          return {ok: true, duplicate: false, result: receipt(event)};
        }
        const args = request.args;
        switch (request.operation) {
          case 'ISSUE': {
            fields(args, ['employeeId', 'codeHash']);
            const target = config.employees[args.employeeId];
            if (!target || !target.active || !codePattern.test(args.codeHash || '') || state.codes[args.codeHash]) fail('ENROLL_INVALID');
            return append('ISSUE', {codeHash: args.codeHash, employeeId: args.employeeId, expiresAt: epoch + 600000});
          }
          case 'ENROLL': {
            const codeHash = crypto.sha256(args.code), code = state.codes[codeHash];
            if (!code || code.used || code.expiresAt <= epoch || state.devices[request.deviceId]) fail('ENROLL_INVALID');
            const target = config.employees[code.employeeId];
            if (!target || !target.active) fail('EMPLOYEE_DISABLED');
            return append('ENROLL', {codeHash, deviceId: request.deviceId, employeeId: code.employeeId, keyHex: args.keyHex, expiresAt: epoch + 30 * 86400000});
          }
          case 'DEVICES':
            fields(args, []);
            return {ok: true, result: Object.values(state.devices).map(value => ({deviceId: value.deviceId, employeeId: value.employeeId, active: value.active, expiresAt: value.expiresAt}))};
          case 'REVOKE':
            fields(args, ['deviceId']);
            if (!state.devices[args.deviceId]) fail('NOT_FOUND');
            return append('REVOKE', {deviceId: args.deviceId});
          case 'PROFILE': {
            fields(args, []);
            const rows = state.clocks.filter(row => row.employeeId === device.employeeId && row.company === employee.company);
            const current = NfcClockPolicy.policy(rows, clock.date, !!employee.missingClockInDates?.includes(clock.date));
            return {ok: true, result: {employeeId: device.employeeId, name: employee.name, date: clock.date, allowed: current.allowed, shiftEligible: !!employee.shiftEligible, todayShift: current.ins[0]?.shiftCode || null}};
          }
          case 'LOOKUP': {
            fields(args, ['requestId']);
            const original = state.requests[args.requestId];
            if (!original || original.owner !== request.deviceId) fail('NOT_FOUND');
            return {ok: true, result: {...receipt(original), eventKind: original.kind}};
          }
          case 'CLAIM': {
            fields(args, ['tagId', 'e', 'c']);
            const tag = config.tags[args.tagId];
            if (!tag || !employee.allowedSites.includes(tag.siteId)) fail('SITE_NOT_PERMITTED');
            let verified;
            try { verified = NfcCrypto.verify(tag, args); } catch (_) { fail('TAG_INVALID'); }
            if (verified.counter <= (state.counters[args.tagId] ?? -1)) fail('TAG_REPLAY');
            return append('CLAIM', {deviceId: request.deviceId, tagId: args.tagId, counter: verified.counter, date: clock.date, expiresAt: epoch + 120000});
          }
          case 'PUNCH': {
            fields(args, ['grantId', 'type', 'expectedDate', 'shiftCode']);
            const grant = state.grants[args.grantId];
            if (!grant || grant.deviceId !== request.deviceId || grant.used || grant.expiresAt <= epoch) fail('SCAN_REQUIRED');
            if (args.expectedDate !== clock.date || grant.date !== clock.date) fail('CLOCK_DAY_CHANGED');
            const tag = config.tags[grant.tagId];
            if (!tag?.enabled || !employee.allowedSites.includes(tag.siteId)) fail('SITE_NOT_PERMITTED');
            const rows = state.clocks.filter(row => row.employeeId === device.employeeId && row.company === employee.company);
            const values = NfcClockPolicy.prepare({rows, now: clock, employee, hasClockInRequest: !!employee.missingClockInDates?.includes(clock.date), type: args.type, shiftCode: args.shiftCode});
            const row = {...values, requestId: request.requestId, kind: 'CLOCK', employeeId: device.employeeId, company: employee.company, ...clock, type: args.type, source: 'NFC', siteCode: tag.siteId, siteName: tag.siteName};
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
if (typeof module !== 'undefined') module.exports = NfcService;
