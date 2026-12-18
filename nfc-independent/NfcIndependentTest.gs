var sjcl = {cipher: {}, exception: {invalid: function(message) {this.message = message;}}};
'use strict';
var NfcProtocol = (function () {
  // google.script.run can reorder object members during serialization.
  // Sign a deterministic representation at both ends, including nested values.
  function stable(value) {
    if (value === null || typeof value !== 'object') {
      const encoded = JSON.stringify(value);
      if (encoded === undefined || typeof value === 'number' && !Number.isFinite(value)) throw Error('INVALID_MESSAGE');
      return encoded;
    }
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
  }
  function canonical(request) {
    return stable([1, request.deviceId, request.requestId, request.operation, request.args, request.issuedAt]);
  }
  return {stable, canonical};
})();
if (typeof module !== 'undefined') module.exports = NfcProtocol;

/** @fileOverview Low-level AES implementation.
 *
 * This file contains a low-level implementation of AES, optimized for
 * size and for efficiency on several browsers.  It is based on
 * OpenSSL's aes_core.c, a public-domain implementation by Vincent
 * Rijmen, Antoon Bosselaers and Paulo Barreto.
 *
 * An older version of this implementation is available in the public
 * domain, but this one is (c) Emily Stark, Mike Hamburg, Dan Boneh,
 * Stanford University 2008-2010 and BSD-licensed for liability
 * reasons.
 *
 * @author Emily Stark
 * @author Mike Hamburg
 * @author Dan Boneh
 */

/**
 * Schedule out an AES key for both encryption and decryption.  This
 * is a low-level class.  Use a cipher mode to do bulk encryption.
 *
 * @constructor
 * @param {Array} key The key as an array of 4, 6 or 8 words.
 */
sjcl.cipher.aes = function (key) {
  if (!this._tables[0][0][0]) {
    this._precompute();
  }
  
  var i, j, tmp,
    encKey, decKey,
    sbox = this._tables[0][4], decTable = this._tables[1],
    keyLen = key.length, rcon = 1;
  
  if (keyLen !== 4 && keyLen !== 6 && keyLen !== 8) {
    throw new sjcl.exception.invalid("invalid aes key size");
  }
  
  this._key = [encKey = key.slice(0), decKey = []];
  
  // schedule encryption keys
  for (i = keyLen; i < 4 * keyLen + 28; i++) {
    tmp = encKey[i-1];
    
    // apply sbox
    if (i%keyLen === 0 || (keyLen === 8 && i%keyLen === 4)) {
      tmp = sbox[tmp>>>24]<<24 ^ sbox[tmp>>16&255]<<16 ^ sbox[tmp>>8&255]<<8 ^ sbox[tmp&255];
      
      // shift rows and add rcon
      if (i%keyLen === 0) {
        tmp = tmp<<8 ^ tmp>>>24 ^ rcon<<24;
        rcon = rcon<<1 ^ (rcon>>7)*283;
      }
    }
    
    encKey[i] = encKey[i-keyLen] ^ tmp;
  }
  
  // schedule decryption keys
  for (j = 0; i; j++, i--) {
    tmp = encKey[j&3 ? i : i - 4];
    if (i<=4 || j<4) {
      decKey[j] = tmp;
    } else {
      decKey[j] = decTable[0][sbox[tmp>>>24      ]] ^
                  decTable[1][sbox[tmp>>16  & 255]] ^
                  decTable[2][sbox[tmp>>8   & 255]] ^
                  decTable[3][sbox[tmp      & 255]];
    }
  }
};

sjcl.cipher.aes.prototype = {
  // public
  /* Something like this might appear here eventually
  name: "AES",
  blockSize: 4,
  keySizes: [4,6,8],
  */
  
  /**
   * Encrypt an array of 4 big-endian words.
   * @param {Array} data The plaintext.
   * @return {Array} The ciphertext.
   */
  encrypt:function (data) { return this._crypt(data,0); },
  
  /**
   * Decrypt an array of 4 big-endian words.
   * @param {Array} data The ciphertext.
   * @return {Array} The plaintext.
   */
  decrypt:function (data) { return this._crypt(data,1); },
  
  /**
   * The expanded S-box and inverse S-box tables.  These will be computed
   * on the client so that we don't have to send them down the wire.
   *
   * There are two tables, _tables[0] is for encryption and
   * _tables[1] is for decryption.
   *
   * The first 4 sub-tables are the expanded S-box with MixColumns.  The
   * last (_tables[01][4]) is the S-box itself.
   *
   * @private
   */
  _tables: [[[],[],[],[],[]],[[],[],[],[],[]]],

  /**
   * Expand the S-box tables.
   *
   * @private
   */
  _precompute: function () {
   var encTable = this._tables[0], decTable = this._tables[1],
       sbox = encTable[4], sboxInv = decTable[4],
       i, x, xInv, d=[], th=[], x2, x4, x8, s, tEnc, tDec;

    // Compute double and third tables
   for (i = 0; i < 256; i++) {
     th[( d[i] = i<<1 ^ (i>>7)*283 )^i]=i;
   }
   
   for (x = xInv = 0; !sbox[x]; x ^= x2 || 1, xInv = th[xInv] || 1) {
     // Compute sbox
     s = xInv ^ xInv<<1 ^ xInv<<2 ^ xInv<<3 ^ xInv<<4;
     s = s>>8 ^ s&255 ^ 99;
     sbox[x] = s;
     sboxInv[s] = x;
     
     // Compute MixColumns
     x8 = d[x4 = d[x2 = d[x]]];
     tDec = x8*0x1010101 ^ x4*0x10001 ^ x2*0x101 ^ x*0x1010100;
     tEnc = d[s]*0x101 ^ s*0x1010100;
     
     for (i = 0; i < 4; i++) {
       encTable[i][x] = tEnc = tEnc<<24 ^ tEnc>>>8;
       decTable[i][s] = tDec = tDec<<24 ^ tDec>>>8;
     }
   }
   
   // Compactify.  Considerable speedup on Firefox.
   for (i = 0; i < 5; i++) {
     encTable[i] = encTable[i].slice(0);
     decTable[i] = decTable[i].slice(0);
   }
  },
  
  /**
   * Encryption and decryption core.
   * @param {Array} input Four words to be encrypted or decrypted.
   * @param dir The direction, 0 for encrypt and 1 for decrypt.
   * @return {Array} The four encrypted or decrypted words.
   * @private
   */
  _crypt:function (input, dir) {
    if (input.length !== 4) {
      throw new sjcl.exception.invalid("invalid aes block size");
    }
    
    var key = this._key[dir],
        // state variables a,b,c,d are loaded with pre-whitened data
        a = input[0]           ^ key[0],
        b = input[dir ? 3 : 1] ^ key[1],
        c = input[2]           ^ key[2],
        d = input[dir ? 1 : 3] ^ key[3],
        a2, b2, c2,
        
        nInnerRounds = key.length/4 - 2,
        i,
        kIndex = 4,
        out = [0,0,0,0],
        table = this._tables[dir],
        
        // load up the tables
        t0    = table[0],
        t1    = table[1],
        t2    = table[2],
        t3    = table[3],
        sbox  = table[4];
 
    // Inner rounds.  Cribbed from OpenSSL.
    for (i = 0; i < nInnerRounds; i++) {
      a2 = t0[a>>>24] ^ t1[b>>16 & 255] ^ t2[c>>8 & 255] ^ t3[d & 255] ^ key[kIndex];
      b2 = t0[b>>>24] ^ t1[c>>16 & 255] ^ t2[d>>8 & 255] ^ t3[a & 255] ^ key[kIndex + 1];
      c2 = t0[c>>>24] ^ t1[d>>16 & 255] ^ t2[a>>8 & 255] ^ t3[b & 255] ^ key[kIndex + 2];
      d  = t0[d>>>24] ^ t1[a>>16 & 255] ^ t2[b>>8 & 255] ^ t3[c & 255] ^ key[kIndex + 3];
      kIndex += 4;
      a=a2; b=b2; c=c2;
    }
        
    // Last round.
    for (i = 0; i < 4; i++) {
      out[dir ? 3&-i : i] =
        sbox[a>>>24      ]<<24 ^ 
        sbox[b>>16  & 255]<<16 ^
        sbox[c>>8   & 255]<<8  ^
        sbox[d      & 255]     ^
        key[kIndex++];
      a2=a; a=b; b=c; c=d; d=a2;
    }
    
    return out;
  }
};


'use strict';
// NXP AN12196 Rev 2.0, sections 3.3 and 3.4.4.2.1.
// This profile requires encrypted PICC data and an empty SDMMAC input.
var NfcCrypto = (function () {
  function hex(bytes) {
    return Array.from(bytes, value => (value & 255).toString(16).padStart(2, '0')).join('').toUpperCase();
  }
  function bytes(value, length) {
    if (typeof value !== 'string' || !/^[0-9a-f]+$/i.test(value) || value.length !== length * 2) {
      throw Error('INVALID_HEX');
    }
    return value.match(/../g).map(pair => parseInt(pair, 16));
  }
  function words(input) {
    const result = [];
    for (let i = 0; i < input.length; i += 4) {
      result.push((input[i] << 24) | (input[i + 1] << 16) | (input[i + 2] << 8) | input[i + 3]);
    }
    return result;
  }
  function block(key, input, decrypt) {
    const cipher = new sjcl.cipher.aes(words(key));
    const result = decrypt ? cipher.decrypt(words(input)) : cipher.encrypt(words(input));
    return result.flatMap(value => [value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255]);
  }
  function xor(a, b) {
    return a.map((value, index) => value ^ b[index]);
  }
  function doubleBlock(input) {
    const result = input.map((value, index) => ((value << 1) & 255) | ((input[index + 1] || 0) >>> 7));
    if (input[0] & 128) result[15] ^= 135;
    return result;
  }
  function cmac(key, message) {
    const first = doubleBlock(block(key, Array(16).fill(0)));
    const second = doubleBlock(first);
    const count = Math.max(1, Math.ceil(message.length / 16));
    const complete = message.length > 0 && message.length % 16 === 0;
    let last = message.slice((count - 1) * 16);
    if (!complete) {
      last.push(128);
      while (last.length < 16) last.push(0);
    }
    last = xor(last, complete ? first : second);
    let state = Array(16).fill(0);
    for (let index = 0; index < count - 1; index++) {
      state = block(key, xor(state, message.slice(index * 16, index * 16 + 16)));
    }
    return block(key, xor(state, last));
  }
  function equal(a, b) {
    if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let difference = 0;
    for (let index = 0; index < a.length; index++) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
    return difference === 0;
  }
  function verify(tag, proof) {
    if (!tag || tag.enabled !== true || tag.profile !== 'PICC_ENCRYPTED_EMPTY_MAC') throw Error('TAG_INVALID');
    const plain = block(bytes(tag.metaKey, 16), bytes(proof.e, 16), true);
    if (plain[0] !== 199 || hex(plain.slice(1, 8)) !== tag.uid.toUpperCase()) throw Error('TAG_INVALID');
    const counterBytes = plain.slice(8, 11);
    const vector = bytes('3CC300010080', 6).concat(plain.slice(1, 8), counterBytes);
    const sessionKey = cmac(bytes(tag.readKey, 16), vector);
    const expected = hex(cmac(sessionKey, []).filter((_, index) => index % 2 === 1));
    if (!equal(expected, String(proof.c).toUpperCase())) throw Error('TAG_INVALID');
    return {uid: tag.uid.toUpperCase(), counter: counterBytes[0] + counterBytes[1] * 256 + counterBytes[2] * 65536};
  }
  return {hex, bytes, block, cmac, equal, verify};
})();
if (typeof module !== 'undefined') module.exports = NfcCrypto;

'use strict';
// Sequence and shift rules are traced to the deployed V2StaffClock v33.
var NfcClockPolicy = (function () {
  const types = ['上班', '下班', '中途離開', '返回'];
  function policy(rows, date, hasClockInRequest) {
    const today = rows.filter(row => row.date === date).sort((a, b) => a.time.localeCompare(b.time));
    const ins = today.filter(row => row.type === '上班');
    if (ins.length > 1) throw Error('NORMAL_DUPLICATE');
    const last = today[today.length - 1];
    const outside = last && last.type === '中途離開';
    let allowed;
    if (last && last.type === '下班') allowed = [];
    else if (!ins.length) allowed = last ? (hasClockInRequest ? ['下班'] : []) : (hasClockInRequest ? ['上班', '下班'] : ['上班']);
    else allowed = outside ? ['返回'] : ['中途離開', '下班'];
    return {today, ins, last, outside, allowed};
  }
  function prepare({rows, now, employee, hasClockInRequest = false, type, shiftCode}) {
    if (!types.includes(type)) throw Error('CLOCK_INPUT_INVALID');
    const state = policy(rows, now.date, hasClockInRequest);
    const {today, ins, last, outside} = state;
    if (today.some(row => row.time >= now.time)) throw Error('CLOCK_ORDER_INVALID');
    if (last && last.type === '下班') throw Error('CLOCK_DAY_CLOSED');
    if (type === '上班' && last) throw Error('CLOCK_ALREADY_STARTED');
    const withRequest = type === '下班' && !ins.length && hasClockInRequest;
    if (type !== '上班' && !ins.length && !withRequest) throw Error('CLOCK_START_REQUIRED');
    if (type === '返回' && !outside) throw Error('CLOCK_LEAVE_REQUIRED');
    if ((type === '中途離開' || type === '下班') && outside) throw Error('CLOCK_RETURN_REQUIRED');
    if (today.some(row => row.time.slice(0, 5) === now.time.slice(0, 5))) throw Error('SAME_MINUTE');
    if (shiftCode !== undefined && !['STANDARD', 'EARLY'].includes(shiftCode)) throw Error('SHIFT_INVALID');
    if (!employee.shiftEligible && shiftCode !== undefined && shiftCode !== 'STANDARD') throw Error('SHIFT_NOT_ALLOWED');
    let selectedShift = 'STANDARD';
    if (employee.shiftEligible) {
      if (type === '上班' || withRequest) {
        if (shiftCode === undefined) throw Error('SHIFT_REQUIRED');
        selectedShift = shiftCode;
      } else {
        if (ins.length !== 1 || !['STANDARD', 'EARLY'].includes(ins[0].shiftCode)) throw Error('SHIFT_IN_NOT_CONFIRMED');
        selectedShift = ins[0].shiftCode;
        if (shiftCode !== undefined && shiftCode !== selectedShift) throw Error('SHIFT_MISMATCH');
      }
    }
    return {segment: last ? (last.segment || 1) + (type === '返回' ? 1 : 0) : 1, shiftCode: selectedShift};
  }
  const errors = ['CLOCK_INPUT_INVALID', 'CLOCK_ORDER_INVALID', 'CLOCK_DAY_CLOSED', 'CLOCK_ALREADY_STARTED', 'CLOCK_START_REQUIRED', 'CLOCK_LEAVE_REQUIRED', 'CLOCK_RETURN_REQUIRED', 'SAME_MINUTE', 'SHIFT_INVALID', 'SHIFT_NOT_ALLOWED', 'SHIFT_REQUIRED', 'SHIFT_IN_NOT_CONFIRMED', 'SHIFT_MISMATCH'];
  return {types, policy, prepare, errors};
})();
if (typeof module !== 'undefined') module.exports = NfcClockPolicy;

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

'use strict';
// Private owner-only personalization for the first physical isolated-test card.
// Key material is persisted before it is displayed and is never put in URLs,
// frontend assets, logs or the attendance journal. Reopening never rotates keys.
function nfcOwnerCard01() {
  var active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) return {ok: false, code: 'OWNER_REQUIRED'};
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) return {ok: false, code: 'BUSY'};
  try {
    var config = nfcConfig_(), props = PropertiesService.getScriptProperties();
    if (!/^[a-f0-9]{64}$/.test(config.adminKey || '')) throw Error('ADMIN_KEY_REQUIRED');
    var property = 'NFC_CARD_SETUP_CARD01', saved = props.getProperty(property);
    var record = saved ? JSON.parse(saved) : null;
    if (!record) {
      var nonce = Utilities.getUuid();
      var keys = {};
      [0, 1, 2].forEach(function (slot) {
        var domain = 'nfc-card-personalization-v1|CARD01|0432223A9B2390|' + slot + '|' + nonce;
        keys[slot] = NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(domain).getBytes(), NfcCrypto.bytes(config.adminKey, 32))).slice(0, 32).toUpperCase();
      });
      record = {v: 1, tagId: 'CARD01', uid: '0432223A9B2390', keys: keys, createdAt: new Date().toISOString()};
      // Separate write permits recovery after an interrupted configuration write.
      props.setProperty(property, JSON.stringify(record));
    }
    if (record.v !== 1 || record.tagId !== 'CARD01' || record.uid !== '0432223A9B2390' || !record.keys ||
        ![0, 1, 2].every(function (slot) {return /^[A-F0-9]{32}$/.test(record.keys[slot] || '');}) ||
        new Set([record.keys[0], record.keys[1], record.keys[2]]).size !== 3) throw Error('TAG_SETUP_INVALID');
    var tag = {enabled: true, profile: 'PICC_ENCRYPTED_EMPTY_MAC', uid: record.uid,
      metaKey: record.keys[2], readKey: record.keys[1], siteId: 'TEST_SITE', siteName: '第一張實體測試卡'};
    var tags = JSON.parse(props.getProperty('NFC_TEST_TAGS') || '{}');
    if (tags.CARD01 && NfcProtocol.stable(tags.CARD01) !== NfcProtocol.stable(tag)) throw Error('TAG_CONFIG_CONFLICT');
    tags.CARD01 = tag;
    props.setProperty('NFC_TEST_TAGS', JSON.stringify(tags));
    if (props.getProperty(property) !== JSON.stringify(record) || props.getProperty('NFC_TEST_TAGS') !== JSON.stringify(tags)) throw Error('TAG_SETUP_NOT_SAVED');
    var base = 'https://line-punch.github.io/attendance-v2-batch-qa/nfc-independent/';
    return {ok: true, result: {tagId: record.tagId, uid: record.uid, keys: record.keys, baseUrl: base,
      template: base + '#t=CARD01&e={picc}&c={cmac}', cmacKeyNumber: 1, piccKeyNumber: 2, environment: config.environment}};
  } catch (_) {return {ok: false, code: 'TAG_SETUP_UNAVAILABLE'};}
  finally {lock.releaseLock();}
}

function nfcCardSetupPage_() {
  // The public shell contains no key material. Only a signed-in project owner
  // receives the private response, through google.script.run (no messaging API).
  return HtmlService.createHtmlOutput(`<!doctype html><html lang="zh-Hant"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>NFC 第一張卡設定</title>
<style>body{font:20px system-ui;margin:0;background:#eef3f4;color:#213432}main{max-width:660px;margin:auto;padding:22px}h1{font-size:28px}section{background:white;padding:20px;border-radius:16px;margin:18px 0}button{font:inherit;background:#326654;color:white;border:0;border-radius:10px;padding:15px;width:100%;margin:8px 0}input,textarea{box-sizing:border-box;width:100%;font:16px ui-monospace,monospace;padding:14px;border:1px solid #c8d2d2;border-radius:8px}label{display:block;margin:18px 0 8px;font-weight:bold}p{line-height:1.6}#status{white-space:pre-line}small{font-size:16px}button:disabled{opacity:.5}</style></head><body><main>
<h1>NFC 第一張卡設定</h1><p>卡片尾碼 23:90・獨立測試</p>
<section><p>請使用詠晨管理者 Google 帳號開啟。設定資料只會提供給管理者；重新開啟會取回同一組金鑰。</p>
<button id="load">開啟我的卡片設定</button><p id="status" role="status">尚未讀取設定。</p></section>
<section><h2>登記測試手機</h2><p>產生一次性設定碼，再貼到 NFC 備援打卡頁的「設定碼」欄位。</p>
<button id="issuePhone">產生手機設定碼</button><p id="codeStatus" role="status">設定碼有效 10 分鐘，只能使用一次。</p>
<div id="phoneSetup" hidden><label for="phoneCode">手機設定碼</label><input id="phoneCode" type="password" readonly autocomplete="off"><button data-copy="phoneCode">複製手機設定碼</button></div></section>
<section id="settings" hidden><p>金鑰已保存於私人測試服務。請直接複製到 NFC Utils，金鑰不必傳到聊天裡。</p>
<label for="base">基础网址</label><input id="base" readonly><button data-copy="base">複製基础网址</button>
<label for="template">自定义模板</label><textarea id="template" readonly rows="4"></textarea><button data-copy="template">複製自定义模板</button>
<label for="key1">新密钥 1：CMAC</label><input id="key1" type="password" readonly autocomplete="off"><button data-copy="key1">複製新密钥 1</button>
<label for="key2">新密钥 2：PICC</label><input id="key2" type="password" readonly autocomplete="off"><button data-copy="key2">複製新密钥 2</button>
<label for="key0">新密钥 0：卡片管理</label><input id="key0" type="password" readonly autocomplete="off"><button data-copy="key0">複製新密钥 0</button>
<p>請依引導先檢查目前金鑰，再依序更改 1、2、0。CMAC 選 1，PICC 選 2，讀取次數上限維持關閉。</p>
<button id="hide">隱藏設定</button></section></main><script>
const el=id=>document.getElementById(id);let busy=false;
el('load').onclick=()=>{if(busy)return;busy=true;el('load').disabled=true;el('status').textContent='正在確認管理者並讀取設定……';
google.script.run.withSuccessHandler(reply=>{busy=false;el('load').disabled=false;
if(!reply||!reply.ok){el('status').textContent=reply&&reply.code==='OWNER_REQUIRED'?'目前沒有辨識到詠晨管理者帳號。請先在 Safari 登入建立測試服務的 Google 帳號，再重開此頁。':'設定服務暫時無法確認，請稍後重新開啟；已保存的金鑰不會自動更換。';return;}
const data=reply.result;el('base').value=data.baseUrl;el('template').value=data.template;[0,1,2].forEach(n=>el('key'+n).value=data.keys[n]);el('settings').hidden=false;el('status').textContent='設定已保存。請使用下方複製按鈕。';
}).withFailureHandler(()=>{busy=false;el('load').disabled=false;el('status').textContent='目前無法連線，請重新開啟設定。';}).nfcOwnerCard01();};
let phoneRequestId=null;
el('issuePhone').onclick=()=>{el('issuePhone').disabled=true;el('codeStatus').textContent='正在確認管理者並產生設定碼……';
if(!phoneRequestId){const random=crypto.getRandomValues(new Uint8Array(16));phoneRequestId=Array.from(random,n=>n.toString(16).padStart(2,'0')).join('');}
google.script.run.withSuccessHandler(reply=>{el('issuePhone').disabled=false;
if(!reply||!reply.ok){el('codeStatus').textContent=reply&&reply.code==='OWNER_REQUIRED'?'請在 Safari 以詠晨管理者 Google 帳號開啟這一頁。':'暫時無法確認，請按同一按鈕重試。';return;}
phoneRequestId=null;el('phoneCode').value=reply.result.code;el('phoneSetup').hidden=false;el('codeStatus').textContent='手機設定碼已產生，有效 10 分鐘。請按下方「複製手機設定碼」。';
}).withFailureHandler(()=>{el('issuePhone').disabled=false;el('codeStatus').textContent='暫時無法連線，請按同一按鈕重試。';}).nfcOwnerIssueCode(phoneRequestId);};
document.querySelectorAll('[data-copy]').forEach(button=>button.onclick=async()=>{const field=el(button.dataset.copy);let copied=false;
try{await navigator.clipboard.writeText(field.value);copied=true;}catch(_){const oldType=field.type;if(oldType==='password')field.type='text';field.focus();field.select();try{copied=document.execCommand('copy');}catch(_){}if(oldType==='password')field.type='password';}
el(field.id==='phoneCode'?'codeStatus':'status').textContent=copied?'已複製：'+button.textContent.replace('複製',''):'無法自動複製，請長按欄位並選擇複製。';});
el('hide').onclick=()=>{['base','template','key0','key1','key2'].forEach(id=>el(id).value='');el('settings').hidden=true;el('status').textContent='已隱藏。需要時可再開啟同一組設定。';};
<\/script></body></html>`).addMetaTag('viewport', 'width=device-width,initial-scale=1');
}

'use strict';
// A new standalone test project. Source IDs and employee data are never read.
function nfcInitializeTest() {
  var active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) throw Error('OWNER_REQUIRED');
  var props = PropertiesService.getScriptProperties();
  if (!/^[a-f0-9]{64}$/.test(props.getProperty('NFC_ADMIN_KEY') || '')) throw Error('ADMIN_KEY_REQUIRED');
  if (props.getProperty('NFC_TEST_BOOK')) throw Error('ALREADY_INITIALIZED');
  var book = SpreadsheetApp.create('YC_NFC_INDEPENDENT_TEST_20261217');
  var sheet = book.getSheets()[0];
  sheet.setName('NFC測試流水');
  sheet.getRange(1, 1, 1, 3).setValues([['EVENT_ID', 'EVENT_JSON', 'SHA256']]);
  sheet.setFrozenRows(1);
  props.setProperties({NFC_TEST_BOOK: book.getId(), NFC_MODE: 'ISOLATED_TEST'});
  console.log('NFC isolated test initialized.');
}
function nfcConfig_() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('NFC_MODE') !== 'ISOLATED_TEST') throw Error('TEST_MODE_REQUIRED');
  var tags=JSON.parse(props.getProperty('NFC_TEST_TAGS')||'{}');
  var until=Number(props.getProperty('NFC_REHEARSAL_UNTIL')||0),now=Date.now();
  if(tags.CARD01&&tags.CARD01.enabled===false&&until>now&&until<=now+30*60000)tags.CARD01=Object.assign({},tags.CARD01,{enabled:true});
  return {
    environment: 'ISOLATED_TEST',
    adminId: 'NFC_TEST_ADMIN_20261217',
    adminKey: props.getProperty('NFC_ADMIN_KEY'),
    employees: {TEST001: {name: 'NFC測試員工', active: true, company: 'TEST_CO', allowedSites: ['TEST_SITE'], shiftEligible: false}},
    tags: tags
  };
}
function nfcHash_(text) {
  return NfcCrypto.hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8)).toLowerCase();
}
function nfcStore_() {
  var props = PropertiesService.getScriptProperties();
  var book = SpreadsheetApp.openById(props.getProperty('NFC_TEST_BOOK'));
  if (book.getName() !== 'YC_NFC_INDEPENDENT_TEST_20261217') throw Error('TEST_BOOK_REQUIRED');
  var sheet = book.getSheetByName('NFC測試流水');
  var expected = ['EVENT_ID', 'EVENT_JSON', 'SHA256'];
  if (!sheet || sheet.getLastColumn() !== 3 || JSON.stringify(sheet.getRange(1, 1, 1, 3).getValues()[0]) !== JSON.stringify(expected)) throw Error('JOURNAL_SCHEMA_INVALID');
  var locked = false;
  return {
    transaction: function (callback) {
      var lock = LockService.getScriptLock();
      if (!lock.tryLock(15000)) throw Error('BUSY');
      locked = true;
      try {
        var values = sheet.getLastRow() > 1 ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues() : [];
        var events = values.map(function (row) {
          if (nfcHash_(row[1]) !== row[2]) throw Error('JOURNAL_INTEGRITY_INVALID');
          var event = JSON.parse(row[1]);
          if (event.id !== row[0]) throw Error('JOURNAL_INTEGRITY_INVALID');
          return event;
        });
        return callback(events);
      } finally {
        locked = false;
        lock.releaseLock();
      }
    },
    append: function (event) {
      if (!locked) throw Error('LOCK_REQUIRED');
      var serialized = JSON.stringify(event);
      if (serialized.length > 30000) throw Error('EVENT_TOO_LARGE');
      var row = [event.id, serialized, nfcHash_(serialized)], index = sheet.getLastRow() + 1;
      sheet.getRange(index, 1, 1, 3).setNumberFormat('@').setValues([row]);
      SpreadsheetApp.flush();
      if (JSON.stringify(sheet.getRange(index, 1, 1, 3).getValues()[0]) !== JSON.stringify(row)) throw Error('WRITE_RESULT_UNKNOWN');
    }
  };
}
function nfcCall(request) {
  try {
    if (JSON.stringify(request).length > 8192) throw Error('REQUEST_TOO_LARGE');
    var service = NfcService.create({
      store: nfcStore_(), config: nfcConfig_(), now: Date.now,
      crypto: {
        equal: NfcCrypto.equal, sha256: nfcHash_,
        hmac: function (key, value) {
          return NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(value).getBytes(), NfcCrypto.bytes(key, 32))).toLowerCase();
        }
      }
    });
    return service.handle(request);
  } catch (_) { return {ok: false, code: 'SERVICE_UNAVAILABLE'}; }
}
function nfcOwnerIssueCode(requestId) {
  var active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) return {ok: false, code: 'OWNER_REQUIRED'};
  if (!/^[a-f0-9]{32}$/.test(requestId || '')) return {ok: false, code: 'INVALID_INPUT'};
  var config = nfcConfig_();
  function sign(value) {
    return NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(value).getBytes(), NfcCrypto.bytes(config.adminKey, 32))).toLowerCase();
  }
  // A PRF keyed by the private random administrator key creates an unpredictable
  // code. The browser's request ID makes an interrupted owner action idempotent.
  var code = sign('owner-enrollment-' + requestId);
  var request = {v: 1, deviceId: config.adminId, requestId: 'OWNER_' + requestId, operation: 'ISSUE', args: {employeeId: 'TEST001', codeHash: nfcHash_(code)}, issuedAt: Date.now()};
  request.signature = sign(NfcService.canonical(request));
  var result = nfcCall(request);
  if (!result.ok) return result;
  return {ok: true, result: {employeeId: 'TEST001', code: code}};
}
function doGet(event) {
  if(event.parameter.rehearsal==='1')return nfcRehearsalOwnerPage_();
  if (event.parameter.setup === 'card1') return nfcCardSetupPage_();
  var channel = String(event.parameter.channel || '');
  if (!/^[a-f0-9]{48}$/.test(channel)) return HtmlService.createHtmlOutput('NFC 測試服務，請從專用打卡頁進入。');
  var origin = 'https://line-punch.github.io';
  var html = '<!doctype html><meta charset="utf-8"><script>' +
    'const origin=' + JSON.stringify(origin) + ',channel=' + JSON.stringify(channel) + ';' +
    'window.addEventListener("message",event=>{' +
    'if(event.origin!==origin||event.source!==window.top||!event.data||event.data.channel!==channel||event.data.kind!=="NFC_CALL")return;' +
    'const id=event.data.id;if(typeof id!=="string"||!/^[a-f0-9]{32}$/.test(id))return;' +
    'const runner=google.script.run.withSuccessHandler(result=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result},origin))' +
    '.withFailureHandler(()=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result:{ok:false,code:"SERVICE_UNAVAILABLE"}},origin));' +
    'if(event.data.request&&event.data.request.operation==="OWNER_ISSUE")runner.nfcOwnerIssueCode(event.data.request.requestId);else runner.nfcCall(event.data.request);' +
    '});window.top.postMessage({kind:"NFC_READY",channel},origin);<\/script>';
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function nfcSmokeTestOwner() {
  var active = Session.getActiveUser().getEmail();
  if (!active || active !== Session.getEffectiveUser().getEmail()) throw Error('OWNER_REQUIRED');
  var props = PropertiesService.getScriptProperties(), config = nfcConfig_();
  var previous = props.getProperty('NFC_SMOKE_RESULT');
  if (previous) {console.log(previous); return;}
  var tag = config.tags.T01;
  if (!tag || tag.uid !== '04DE5F1EACC040' || tag.metaKey !== '00000000000000000000000000000000' || tag.readKey !== '00000000000000000000000000000000') throw Error('OFFICIAL_SAMPLE_REQUIRED');
  var run = Utilities.getUuid().replace(/-/g, ''), sequence = 0;
  function sign(key, value) {
    return NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(value).getBytes(), NfcCrypto.bytes(key, 32))).toLowerCase();
  }
  var deviceId = 'SMOKE_DEVICE_' + run;
  var deviceKey = sign(config.adminKey, 'test-device-' + run);
  var code = sign(config.adminKey, 'test-enrollment-' + run);
  function call(operation, args, admin, original) {
    var request = {v: 1, deviceId: admin ? config.adminId : deviceId, requestId: original || 'SMOKE_' + run + '_' + (++sequence), operation: operation, args: args, issuedAt: Date.now()};
    request.signature = sign(admin ? config.adminKey : deviceKey, NfcService.canonical(request));
    return nfcCall(request);
  }
  var checks = [];
  function requireOk(name, result) {
    if (!result.ok) throw Error(name + ':' + result.code);
    checks.push(name);
    return result.result;
  }
  requireOk('issue-enrollment', call('ISSUE', {employeeId: 'TEST001', codeHash: nfcHash_(code)}, true));
  requireOk('enroll-phone', call('ENROLL', {code: code, keyHex: deviceKey}));
  try {
    var profile = requireOk('independent-profile', call('PROFILE', {}));
    var claim = requireOk('nxp-real-crypto', call('CLAIM', {tagId: 'T01', e: 'EF963FF7828658A599F3041510671E88', c: '94EED9EE65337086'}));
    var id = 'SMOKE_PUNCH_' + run;
    var args = {grantId: claim.grantId, type: '上班', expectedDate: profile.date};
    var saved = requireOk('durable-clock-write', call('PUNCH', args, false, id));
    var lookup = requireOk('saved-request-lookup', call('LOOKUP', {requestId: id}));
    var duplicate = call('PUNCH', args, false, id);
    if (!duplicate.ok || !duplicate.duplicate || lookup.requestId !== id || saved.source !== 'NFC') throw Error('READBACK_MISMATCH');
    checks.push('idempotent-retry');
  } finally {
    requireOk('revoke-test-phone', call('REVOKE', {deviceId: deviceId}, true));
  }
  if (call('PROFILE', {}).code !== 'AUTH_REQUIRED') throw Error('REVOKE_NOT_EFFECTIVE');
  checks.push('revocation-effective');
  var result = JSON.stringify({environment: 'ISOLATED_TEST', employeeId: 'TEST001', checks: checks, sampleOnly: true, physicalTagTested: false, productionWrites: 0});
  props.setProperty('NFC_SMOKE_RESULT', result);
  console.log(result);
}

'use strict';
// Uses only the existing ISOLATED_TEST project, TEST001 and private test journal.
// The frozen CARD01 property is not changed: temporary enabling is computed by
// nfcConfig_ only while an owner-authorized rehearsal window is still active.
function nfcRehearsalOwner_(){var email=Session.getActiveUser().getEmail();return !!email&&email===Session.getEffectiveUser().getEmail();}
function nfcOwnerRehearsalIssueCode(requestId){
  if(!nfcRehearsalOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  if(!/^[a-f0-9]{32}$/.test(requestId||''))return {ok:false,code:'INVALID_INPUT'};
  var props=PropertiesService.getScriptProperties();
  if(props.getProperty('NFC_MODE')!=='ISOLATED_TEST')return {ok:false,code:'TEST_MODE_REQUIRED'};
  var tags=JSON.parse(props.getProperty('NFC_TEST_TAGS')||'{}');
  if(!tags.CARD01||tags.CARD01.uid!=='0432223A9B2390'||tags.CARD01.enabled!==false)return {ok:false,code:'TEST_CARD_NOT_FROZEN'};
  var until=Date.now()+30*60000;props.setProperty('NFC_REHEARSAL_UNTIL',String(until));
  var result=nfcOwnerIssueCode(requestId);
  if(result.ok)result.result.rehearsalUntil=until;
  return result;
}
function nfcRehearsalOwnerPage_(){return HtmlService.createHtmlOutput(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>NFC 演練設定碼</title><style>
body{font:20px system-ui;background:#fff8df;color:#253a32;margin:0}main{max-width:640px;margin:auto;padding:24px}section{background:white;padding:22px;border-radius:16px}button,input{box-sizing:border-box;font:inherit;width:100%;padding:17px;border-radius:12px;margin:10px 0}button{border:0;background:#326654;color:white}input{border:1px solid #abbcaf}p{line-height:1.6}button:disabled{opacity:.5}</style></head><body><main><h1>NFC 演練設定碼</h1><p>只登記 NFC 測試員工，紀錄只進測試表，不會寫入正式出勤。請使用公司管理者 Google 帳號。</p><section>
<button id="issue">產生演練設定碼（啟用 30 分鐘）</button><p id="status" role="status">設定碼限用一次，有效 10 分鐘。</p><div id="panel" hidden><input id="code" type="password" readonly autocomplete="off"><button id="copy">複製演練設定碼</button></div><a href="https://line-punch.github.io/attendance-v2-batch-qa/nfc-independent/practice/" target="_top">回到 NFC 演練頁</a></section></main><script>
const el=id=>document.getElementById(id);let nonce=null;el('issue').onclick=()=>{el('issue').disabled=true;el('status').textContent='正在啟用測試並產生設定碼……';if(!nonce)nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');google.script.run.withSuccessHandler(reply=>{el('issue').disabled=false;if(!reply||!reply.ok){el('status').textContent=reply&&reply.code==='OWNER_REQUIRED'?'請用公司管理者 Google 帳號在 Safari 開啟。':'暫時無法產生，請稍後重試。';return;}nonce=null;el('code').value=reply.result.code;el('panel').hidden=false;el('status').textContent='演練設定碼已產生，10 分鐘內有效。請複製後回演練頁登記。';}).withFailureHandler(()=>{el('issue').disabled=false;el('status').textContent='連線中斷，請按同一按鈕重試。';}).nfcOwnerRehearsalIssueCode(nonce);};el('copy').onclick=async()=>{const field=el('code');let ok=false;try{await navigator.clipboard.writeText(field.value);ok=true;}catch(_){field.type='text';field.focus();field.select();try{ok=document.execCommand('copy');}catch(_){}field.type='password';}el('status').textContent=ok?'已複製演練設定碼，請回到演練頁貼上。':'請長按設定碼欄位，選擇複製。';};<\/script></body></html>`).addMetaTag('viewport','width=device-width,initial-scale=1');}
