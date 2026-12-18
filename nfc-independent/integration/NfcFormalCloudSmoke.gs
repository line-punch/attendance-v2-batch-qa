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

function nfcFormalCandidateSmokeOwner(){
var active=Session.getActiveUser().getEmail();if(!active||active!==Session.getEffectiveUser().getEmail())throw Error('OWNER_REQUIRED');
var outerSmokeProperties=PropertiesService.getScriptProperties(),previous=outerSmokeProperties.getProperty('NFC_FORMAL_SMOKE_RESULT');if(previous){console.log(previous);return;}
var smokeEpoch=Date.now();function advanceSmokeTime(ms){smokeEpoch+=ms;}var NativeDate=Date;
function SmokeDate(...args){return args.length?new NativeDate(...args):new NativeDate(smokeEpoch);}SmokeDate.now=function(){return smokeEpoch;};SmokeDate.parse=NativeDate.parse;SmokeDate.UTC=NativeDate.UTC;SmokeDate.prototype=NativeDate.prototype;
var result=(function(Date){
var V2StaffUnifiedViews=(function(){var module={exports:{}};
'use strict';
// Preserve every legacy row. Refresh only rows owned by the new service.
function dateKey(v,normalize){
 if(v instanceof Date){if(typeof normalize!=='function')throw Error('UNIFIED_DATE_NORMALIZER_REQUIRED');return normalize(v);}
 const m=String(v||'').match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:$|[ T])/);
 if(!m)throw Error('UNIFIED_DATE_INVALID');
 return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
}
function timeKey(v,normalize){
 if(v instanceof Date){if(typeof normalize!=='function')throw Error('UNIFIED_TIME_NORMALIZER_REQUIRED');return normalize(v);}
 const m=String(v||'').match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
 if(!m)throw Error('UNIFIED_TIME_INVALID');
 return m[1].padStart(2,'0')+':'+m[2]+':'+(m[3]||'00');
}
function merge(existing,incoming,kind,normalizers={}){
 if(!['clock','leaves','missing'].includes(kind)||!Array.isArray(existing)||!Array.isArray(incoming)||
    !incoming.length||!existing.length||JSON.stringify(existing[0])!==JSON.stringify(incoming[0]))throw Error('UNIFIED_SCHEMA_INVALID');
 const width=incoming[0].length;
 const result=existing.map(row=>row.slice());
 const newKeys=new Set();
 const day=v=>dateKey(v,normalizers.date),time=v=>timeKey(v,normalizers.time);
 function key(r){return kind==='clock'?[String(r[3]),day(r[1]),String(r[5]),time(r[2])].join('|'):String(r[0]);}
 const clockIndex=kind==='clock'?new Map():null;
 if(clockIndex&&incoming.length>1)result.forEach((old,i)=>{
  if(i===0||!old.some(v=>v!==''&&v!==null))return;
  try{const k=key(old);if(!clockIndex.has(k))clockIndex.set(k,[]);clockIndex.get(k).push(i);}
  catch(e){if(/NORMALIZER_REQUIRED/.test(e.message))throw e;}
 });
 function sameImmutable(a,b){
  if(kind==='clock')return time(a[2])===time(b[2])&&['GPS','NFC'].includes(String(a[10]))&&String(a[10])===String(b[10]);
  const indices=kind==='leaves'?[1,3,4,5,6,7]:[1,3,5,6,7];
  return indices.every(i=>{
   if((kind==='leaves'&&(i===4||i===5))||(kind==='missing'&&i===3))return day(a[i])===day(b[i]);
   if(kind==='missing'&&i===6)return time(a[i])===time(b[i]);
   return String(a[i]??'')===String(b[i]??'');
  });
 }
 for(const row of incoming.slice(1)){
  if(row.length!==width||kind==='clock'&&!['GPS','NFC'].includes(row[10])||kind!=='clock'&&!/^V2_[A-Za-z0-9_-]{8,76}$/.test(String(row[0])))throw Error('UNIFIED_NEW_ROW_INVALID');
  const k=key(row);if(newKeys.has(k))throw Error('UNIFIED_INCOMING_DUPLICATE');newKeys.add(k);
  const matches=clockIndex?(clockIndex.get(k)||[]):[];
  if(!clockIndex)result.forEach((old,i)=>{
   if(i===0||!old.some(v=>v!==''&&v!==null))return;
   // Invalid historical dates remain untouched instead of blocking unrelated rows.
   try{if(key(old)===k)matches.push(i);}catch(e){if(/NORMALIZER_REQUIRED/.test(e.message))throw e;}
  });
  if(matches.length>1)throw Error('UNIFIED_EXISTING_DUPLICATE');
  if(matches.length){
   if(!sameImmutable(result[matches[0]],row))throw Error('UNIFIED_IMMUTABLE_CONFLICT');
   result[matches[0]]=row.slice();
  }else result.push(row.slice());
 }
 return result;
}
module.exports={merge};

return module.exports;})();
/** GENERATED separate YC/YT staff service; all activation flags default OFF. */
var V2StaffCore=(function(){var module={exports:{}};
"use strict";
/**
 * V2 staged backend workflow CORE (pure JS). NOT A GAS WEB ENDPOINT.
 *
 * This is a contract for an independent TEST001 service; adapters must provide
 * verified LINE/HR identity, atomic durable DB transaction, approved calendar,
 * server time and an outbox. Flags default to OFF; no real service is called.
 *
 * LIVE GPS punch handling remains in its already tested separate service.
 * NFC is never accepted here; SUN validation/replay protection remains gated.
 */
(function(root){
const OPERATIONS=[
 "LEAVE_PREVIEW","LEAVE_REQUEST","LEAVE_STATUS","MY_LEAVES",
 "MISSING_REQUEST","MISSING_STATUS","MY_MISSING","HR_PENDING","HR_STATUS","HR_REVIEW"
];
const HR_ONLY=new Set(["HR_PENDING","HR_STATUS","HR_REVIEW"]);
const CLIENT_SCOPE=new Set(["employeeId","empid","userId","lineUserId",
 "company","workplace","role","managerId","approvedBy","sheetId",
 "spreadsheetId","trustedToday","verified","hrRole"]);
const LEAVE_TYPES=new Set(["事假","事假(家庭照顧)","病假","特休","公假","婚假","喪假"]);
const MONTH=/^\d{4}-(0[1-9]|1[0-2])$/;
const REQ=/^[A-Za-z0-9_-]{12,80}$/;
const DATE=/^\d{4}-\d{2}-\d{2}$/;
const TIME=/^([01]\d|2[0-3]):[0-5]\d$/;
const err=(code)=>({ok:false,code});
function validDay(s){
 if(typeof s!=="string"||!DATE.test(s))return false;
 const [y,m,d]=s.split("-").map(Number);
 const t=new Date(Date.UTC(y,m-1,d));
 return t.getUTCFullYear()===y&&t.getUTCMonth()+1===m&&t.getUTCDate()===d;
}
function months(today){
 if(!validDay(today))throw Error("TRUSTED_DATE_MISSING");
 const [y,m]=today.split("-").map(Number);
 return [0,-1,-2].map(d=>new Date(Date.UTC(y,m-1+d,1)).toISOString().slice(0,7));
}
function person(p){
 return !!p&&p.source==="VERIFIED_SERVER_BINDING"&&p.active===true&&
  typeof p.employeeId==="string"&&/^[A-Za-z0-9_-]{2,40}$/.test(p.employeeId)&&
  typeof p.company==="string"&&p.company.length>0&&
  ["STAFF","HR_OWNER"].includes(p.role);
}
function cleanLeave(form){
 if(!form||typeof form!=="object"||Array.isArray(form))return err("INVALID_FORM");
 const keys=Object.keys(form);
 if(keys.some(k=>!["requestId","leaveType","startDate","endDate","unit",
   "fromTime","toTime","reason"].includes(k)))return err("INVALID_FORM_FIELDS");
 if(!REQ.test(String(form.requestId||"")))return err("REQUEST_ID_INVALID");
 if(!LEAVE_TYPES.has(form.leaveType))return err("LEAVE_TYPE_INVALID");
 if(!validDay(form.startDate)||!validDay(form.endDate)||form.startDate>form.endDate)
   return err("LEAVE_DATES_INVALID");
 if(!["DAY","HOURS"].includes(form.unit))return err("LEAVE_UNIT_INVALID");
 if(form.unit==="HOURS"&&
    (form.startDate!==form.endDate||!TIME.test(String(form.fromTime||""))||
     !TIME.test(String(form.toTime||""))||form.fromTime>=form.toTime))
   return err("LEAVE_HOURS_INVALID");
 const reason=String(form.reason||"").trim();
 if(reason.length>500)return err("REASON_TOO_LONG");
 return {ok:true,data:{
  requestId:form.requestId,leaveType:form.leaveType,startDate:form.startDate,
  endDate:form.endDate,unit:form.unit,
  fromTime:form.unit==="HOURS"?form.fromTime:"",
  toTime:form.unit==="HOURS"?form.toTime:"",
  reason
 }};
}
// Calendar days in Asia/Taipei, supplied by the trusted server clock.
function leaveTiming(body,today){
 if(!validDay(today))return err("TRUSTED_DATE_MISSING");
 const elapsed=(Date.parse(today+"T00:00:00Z")-Date.parse(body.startDate+"T00:00:00Z"))/86400000;
 if(elapsed>3)return err("LEAVE_BACKDATE_EXPIRED");
 const late=elapsed>0;
 const reason=body.reason.replace(/^(?:\(假後補請\)\s*)+/,"");
 return {ok:true,late,reason:(late?"(假後補請)":"")+reason};
}
function cleanMissed(form){
 if(!form||typeof form!=="object"||Array.isArray(form))return err("INVALID_FORM");
 if(Object.keys(form).some(k=>!["requestId","date","time","type","reason"].includes(k)))
  return err("INVALID_FORM_FIELDS");
 if(!REQ.test(String(form.requestId||"")))return err("REQUEST_ID_INVALID");
 if(!validDay(form.date)||!TIME.test(String(form.time||""))||
    !["上班","下班","中途離開","返回"].includes(form.type))return err("MISSING_PUNCH_INPUT_INVALID");
 const reason=String(form.reason||"").trim();
 if(!reason||reason.length>500)return err("MISSING_REASON_INVALID");
 return {ok:true,data:{
  requestId:form.requestId,date:form.date,time:form.time,type:form.type,reason
 }};
}
function applicationPeriod(kind,body){
 const b=body||{};
 if(kind==='MISSING')return JSON.stringify([kind,b.date,b.type,b.time]);
 let unit=b.unit;
 if(unit==='LEGACY'&&/^(?:全天|[1-9]\d*(?:\.0+)?天?)$/.test(String(b.legacyUnitLabel||'')))unit='DAY';
 return JSON.stringify([kind,b.leaveType,b.startDate,b.endDate,unit,unit==='HOURS'?b.fromTime:'',unit==='HOURS'?b.toTime:'']);
}
function matchingApplication(tx,kind,employeeId,company,body){
 const key=applicationPeriod(kind,body);
 return tx.list().find(r=>r.kind===kind&&r.employeeId===employeeId&&r.company===company&&['PENDING','APPROVED'].includes(r.status)&&applicationPeriod(kind,r.body)===key)||null;
}
function summary(row){
 if(!row)return null;
 return {requestId:row.requestId,kind:row.kind,
  sourceLabel:row.sourceLabel||"",voidReason:row.voidReason||"",voidedAt:row.voidedAt||"",voidedBy:row.voidedBy||"",retainedRequestId:row.retainedRequestId||"",originalStatus:row.originalStatus||"",status:row.status,legacyStatusLabel:row.legacyStatusLabel||"",employeeId:row.employeeId,submittedAt:row.submittedAt||"",
  ...(row.kind==="LEAVE"?{
    leaveType:row.body.leaveType,reason:row.body.reason||"",startDate:row.body.startDate,
    endDate:row.body.endDate,unit:row.body.unit,
    legacyUnitLabel:row.body.legacyUnitLabel||"",fromTime:row.body.fromTime||"",toTime:row.body.toTime||""
  }:{date:row.body.date,type:row.body.type,time:row.body.time})};
}
function fingerprint(kind,employeeId,company,data){
 // Deterministic semantic comparison. This is NOT a cryptographic signature.
 return JSON.stringify([kind,employeeId,company,data]);
}
function create({identity,store,calendar,clock,flags={}}={}){
 if(!identity||typeof identity.verify!=="function"||
    !store||typeof store.read!=="function"||typeof store.transaction!=="function"||
    !calendar||typeof calendar.validateLeave!=="function"||
    !clock||typeof clock.today!=="function")throw Error("MISSING_SECURE_ADAPTERS");
  function handle({operation,payload,credential}={}){
  if(!OPERATIONS.includes(operation))return err("OPERATION_DENIED");
  if(flags[operation]!==true)return err("FEATURE_DISABLED");
  if(!payload||typeof payload!=="object"||Array.isArray(payload)||
     Object.keys(payload).some(k=>CLIENT_SCOPE.has(k)))return err("CLIENT_SCOPE_DENIED");
  let p;
  try{p=identity.verify(credential);}catch(_){return err("AUTH_REQUIRED");}
  if(!person(p))return err("AUTH_REQUIRED");
  if(HR_ONLY.has(operation)&&p.role!=="HR_OWNER")return err("HR_ONLY");
  if(operation==="LEAVE_PREVIEW"||operation==="LEAVE_REQUEST"){
   const parsed=cleanLeave(payload);if(!parsed.ok)return parsed;
   if(operation==="LEAVE_PREVIEW"){
    try{
     const today=clock.today(),timing=leaveTiming(parsed.data,today);
     if(!timing.ok)return timing;
     const r=calendar.validateLeave(parsed.data,p,today);
     return r.ok?{ok:true,readOnly:true,days:null,requestedCalendarDays:r.requestedCalendarDays,settlement:r.settlement}:err(r.code||"CALENDAR_UNVERIFIED");
    }catch(_){return err("CALENDAR_UNVERIFIED");}
   }
   // Repeat identical calendar validation under the actual write lock.
   return store.transaction( tx=>{
    const old=tx.find(parsed.data.requestId);
    const fp=fingerprint("LEAVE",p.employeeId,p.company,parsed.data);
    if(old)return old.fingerprint===fp&&old.employeeId===p.employeeId&&
      old.company===p.company?
      {ok:true,duplicate:true,request:summary(old)}:err("REQUEST_ID_CONFLICT");
    const repeated=matchingApplication(tx,"LEAVE",p.employeeId,p.company,parsed.data);
    if(repeated)return {ok:false,code:"DUPLICATE_APPLICATION",existingRequest:summary(repeated)};
    const submittedDay=clock.today(),timing=leaveTiming(parsed.data,submittedDay);
    if(!timing.ok)return timing;
    let v;
    try{v=calendar.validateLeave(parsed.data,p,submittedDay);}
    catch(_){return err("CALENDAR_UNVERIFIED");}
    if(!v.ok)return err(v.code||"CALENDAR_UNVERIFIED");
    // Calendar-verified days belong in the durable record, not guessed
    // from the browser or later inferred from the date range.
    if(v.settlement!=="OFFLINE_HR"||v.workingDays!==null||!Number.isInteger(v.requestedCalendarDays)||v.requestedCalendarDays<1||v.requestedCalendarDays>31)
      return err("CALENDAR_DAY_COUNT_UNVERIFIED");
    const row={kind:"LEAVE",employeeId:p.employeeId,company:p.company,
      requestId:parsed.data.requestId,
      body:{...parsed.data,reason:timing.reason,lateApplication:timing.late,workingDays:null,requestedCalendarDays:v.requestedCalendarDays,settlement:"OFFLINE_HR"},fingerprint:fp,
      status:"PENDING",submittedAt:submittedDay};
    tx.create(row);
    tx.outbox({type:"LEAVE_SUBMITTED",requestId:row.requestId});
    return {ok:true,duplicate:false,request:summary(row),notification:"QUEUED"};
   });
  }
  if(operation==="MISSING_REQUEST"){
   const parsed=cleanMissed(payload);if(!parsed.ok)return parsed;
   return store.transaction( tx=>{
    const old=tx.find(parsed.data.requestId);
    const fp=fingerprint("MISSING",p.employeeId,p.company,parsed.data);
    if(old)return old.fingerprint===fp&&old.employeeId===p.employeeId&&
      old.company===p.company?
      {ok:true,duplicate:true,request:summary(old)}:err("REQUEST_ID_CONFLICT");
    const submittedDay=clock.today();
    if(!validDay(submittedDay))return err("TRUSTED_DATE_MISSING");
    const elapsed=(Date.parse(submittedDay+"T00:00:00Z")-Date.parse(parsed.data.date+"T00:00:00Z"))/86400000;
    if(elapsed<0||elapsed>1)return err("MISSING_DATE_OUT_OF_RANGE");
    const repeated=matchingApplication(tx,"MISSING",p.employeeId,p.company,parsed.data);
    if(repeated)return {ok:false,code:"DUPLICATE_APPLICATION",existingRequest:summary(repeated)};
    const row={kind:"MISSING",employeeId:p.employeeId,company:p.company,
      requestId:parsed.data.requestId,body:parsed.data,fingerprint:fp,
      status:"PENDING",submittedAt:submittedDay};
    tx.create(row);
    tx.outbox({type:"MISSING_SUBMITTED",requestId:row.requestId});
    return {ok:true,duplicate:false,request:summary(row),notification:"QUEUED"};
   });
  }
  if(operation==="LEAVE_STATUS"||operation==="MISSING_STATUS"){
   if(Object.keys(payload).length!==1||!REQ.test(String(payload.requestId||"")))
    return err("REQUEST_ID_INVALID");
   const kind=operation==="LEAVE_STATUS"?"LEAVE":"MISSING";
   const row=store.read( tx=>tx.find(payload.requestId));
   if(!row||row.kind!==kind||row.employeeId!==p.employeeId||
      row.company!==p.company)
    return err("NOT_FOUND");
   return {ok:true,readOnly:true,request:summary(row)};
  }
  if(operation==="MY_LEAVES"||operation==="MY_MISSING"){
   if(Object.keys(payload).length!==1||typeof payload.month!=="string"||
      !MONTH.test(payload.month))return err("MONTH_INVALID");
   const allowed=months(clock.today());
   if(!allowed.includes(payload.month))return err("MONTH_OUT_OF_RANGE");
   const rows=store.read( tx=>tx.list());
   const start=payload.month+"-01";
   const [yy,mm]=payload.month.split("-").map(Number);
   const end=new Date(Date.UTC(yy,mm,0)).toISOString().slice(0,10);
   const kind=operation==="MY_LEAVES"?"LEAVE":"MISSING";
   const mine=rows.filter(x=>x.kind===kind&&x.employeeId===p.employeeId&&
     x.company===p.company&&
     (kind==="LEAVE"?x.body.startDate<=end&&x.body.endDate>=start:
       x.body.date>=start&&x.body.date<=end)).map(summary);
   return {ok:true,readOnly:true,month:payload.month,
     total:mine.length,requests:mine};
  }
  if(operation==="HR_STATUS"){
   if(Object.keys(payload).length!==1||!REQ.test(String(payload.requestId||"")))
    return err("REQUEST_ID_INVALID");
   const row=store.read( tx=>tx.find(payload.requestId));
   if(!row||row.company!==p.company)return err("NOT_FOUND");
   return {ok:true,readOnly:true,request:summary(row)};
  }
  if(operation==="HR_PENDING"){
   if(Object.keys(payload).length!==0)return err("INVALID_FORM_FIELDS");
   const rows=store.read( tx=>tx.list());
   return {ok:true,readOnly:true,
    pending:rows.filter(x=>x.status==="PENDING"&&x.company===p.company).map(summary)};
  }
  if(operation==="HR_REVIEW"){
   if(Object.keys(payload).some(k=>!["requestId","decision"].includes(k))||
      Object.keys(payload).length!==2||
      !REQ.test(String(payload.requestId||""))||
      !["APPROVE","REJECT"].includes(payload.decision))
    return err("REVIEW_INPUT_INVALID");
   return store.transaction( tx=>{
    const row=tx.find(payload.requestId);
    if(!row||row.company!==p.company)return err("NOT_FOUND");
    const to=payload.decision==="APPROVE"?"APPROVED":"REJECTED";
    if(row.status===to)return {ok:true,duplicate:true,request:summary(row)};
    if(row.status!=="PENDING")return err("REVIEW_CONFLICT");
    const updated={...row,status:to,reviewedAt:clock.today(),
      reviewedBy:p.employeeId};
    tx.replace(updated);
    tx.outbox({type:"REVIEWED",requestId:row.requestId,status:to});
    return {ok:true,duplicate:false,request:summary(updated),notification:"QUEUED"};
   });
  }
  return err("OPERATION_DENIED");
 }
 return Object.freeze({handle});
}
const api=Object.freeze({create,cleanLeave,cleanMissed,person,months,OPERATIONS});
if(typeof module==="object"&&module.exports)module.exports=api;
else root.V2BatchWorkflowCore=api;
})(typeof window!=="undefined"?window:this);


return module.exports;})();
var V2StaffJournal=(function(){var module={exports:{}};
/** GENERATED formal candidate journal; not deployed. QA journal remains unchanged. */
"use strict";
/**
 * TEST001 durable-journal CONTRACT, pure JS, NOT DEPLOYED.
 *
 * Only one exact-purpose ledger sheet in a SEPARATE isolated QA workbook.
 * Its 8 columns:
 * TX_ID | REQUEST_ID | VERSION | ROW_JSON | OUTBOX_JSON | UTC_TIME |
 * PREV_HASH | CONTENT_HASH
 *
 * Each new or revised request + its pending notification occupies ONE row,
 * not two. One journal row is the only mutation per transaction. A failure
 * during/after an append is ambiguous and MUST be re-queried by requestId.
 *
 * Real Google Sheets is NOT an ACID database; ScriptLock, durable journal
 * verification and explicit exception states are required. This model
 * simulates those invariants but cannot certify real Google behavior.
 *
 * IO must provide:
 *   withExclusive( ()=>...)
 *   readRows() => 2D array of exactly 8-column journal records
 *   appendRow(8-element array) => may throw
 *   utcNow() => ISO string
 * No real Google calls or credentials here. No notification delivery.
 */
(function(root){
const HEADERS=Object.freeze([
 "TX_ID","REQUEST_ID","VERSION","ROW_JSON","OUTBOX_JSON",
 "UTC_TIME","PREV_HASH","CONTENT_HASH"
]);
const REQUEST=/^[A-Za-z0-9_-]{12,80}$/;
const deep=x=>JSON.parse(JSON.stringify(x));
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const ERROR=(code)=>{const e=Error(code);e.code=code;return e;};
const MAX_ENTRIES=10000;
function strHash(s){
 // Noncryptographic integrity signal only; NOT a signature.
 let n=2166136261;
 for(let i=0;i<s.length;i++){
  n^=s.charCodeAt(i);n=Math.imul(n,16777619)>>>0;
 }
 return n.toString(16).padStart(8,"0");
}
function ensureRow(row){
 if(!row||typeof row!=="object"||!REQUEST.test(String(row.requestId||""))||
    !["LEAVE","MISSING"].includes(row.kind)||
    !/^[A-Za-z0-9_-]{2,40}$/.test(String(row.employeeId||""))||
    (typeof row.company!=="string"||row.company.length<1||row.company.length>80||row.company.trim()!==row.company||/[\u0000-\u001f\u007f]/.test(row.company))||
    !["PENDING","APPROVED","REJECTED"].includes(row.status))
  throw ERROR("INVALID_MUTATION");
}
function ensureEvent(event,row){
 if(!event||!["LEAVE_SUBMITTED","MISSING_SUBMITTED","REVIEWED"].includes(event.type)||
    event.requestId!==row.requestId)throw ERROR("OUTBOX_REQUIRED");
 if(event.type==="REVIEWED"&&event.status!==row.status)
  throw ERROR("OUTBOX_STATUS_MISMATCH");
 if(event.type!=="REVIEWED"&&row.status!=="PENDING")
  throw ERROR("OUTBOX_STATUS_MISMATCH");
 if(row.kind==="LEAVE"&&event.type==="MISSING_SUBMITTED"||
    row.kind==="MISSING"&&event.type==="LEAVE_SUBMITTED")
  throw ERROR("OUTBOX_KIND_MISMATCH");
}
function decode(lines){
 if(!Array.isArray(lines)||lines.length>MAX_ENTRIES)throw ERROR("LEDGER_SIZE_UNSAFE");
 let latest=new Map(),versions=new Map(),txSeen=new Set(),lastHash="ROOT";
 let events=[];
 for(const r of lines){
  if(!Array.isArray(r)||r.length!==HEADERS.length)
   throw ERROR("LEDGER_FORMAT_UNSAFE");
  const [txId,requestId,ver,rowText,eventText,utcTime,prevHash,hash]=r;
  if(typeof txId!=="string"||!REQUEST.test(String(requestId))||
     !Number.isInteger(ver)||ver<1||txSeen.has(txId)||
     typeof rowText!=="string"||typeof eventText!=="string"||
     typeof utcTime!=="string"||!Number.isFinite(Date.parse(utcTime))||
     prevHash!==lastHash)throw ERROR("LEDGER_CHAIN_INVALID");
  const base=[txId,requestId,ver,rowText,eventText,utcTime,prevHash].join("\u001f");
  if(strHash(base)!==hash)throw ERROR("LEDGER_CONTENT_MISMATCH");
  let item,evt;
  try{item=JSON.parse(rowText);evt=JSON.parse(eventText);}
  catch(_){throw ERROR("LEDGER_JSON_INVALID")}
  ensureRow(item);ensureEvent(evt,item);
  if(item.requestId!==requestId||ver!==(versions.get(requestId)||0)+1)
   throw ERROR("LEDGER_VERSION_CONFLICT");
  const expectedId=requestId+"__V"+ver;
  if(txId!==expectedId)throw ERROR("LEDGER_TX_ID_INVALID");
  if(ver>1){
   const old=latest.get(requestId);
   if(!old||old.employeeId!==item.employeeId||
      old.company!==item.company||old.kind!==item.kind||
      old.fingerprint!==item.fingerprint||
      !["PENDING","APPROVED","REJECTED"].includes(old.status)||
      old.status!=="PENDING"||!["APPROVED","REJECTED"].includes(item.status)||
      evt.type!=="REVIEWED")
    throw ERROR("LEDGER_REVIEW_CONFLICT");
  } else if(evt.type==="REVIEWED")throw ERROR("LEDGER_FIRST_EVENT_INVALID");
  txSeen.add(txId);versions.set(requestId,ver);
  latest.set(requestId,deep(item));
  events.push({...deep(evt),eventKey:txId,delivery:"PENDING"});
  lastHash=hash;
 }
 return {latest,versions,txSeen,lastHash,events,entries:lines.length};
}
function safeReader(state,readonly,changes,events){
 const find= id=>deep(state.latest.get(id)||null);
 return Object.freeze({
  find,list:()=>Array.from(state.latest.values()).map(deep),
  create:readonly?()=>{throw ERROR("READ_ONLY");}: row=>{
   ensureRow(row);
   if(state.latest.has(row.requestId))throw ERROR("DUPLICATE_REQUEST");
   changes.push({kind:"CREATE",row:deep(row)});
  },
  replace:readonly?()=>{throw ERROR("READ_ONLY");}: row=>{
   ensureRow(row);
   if(!state.latest.has(row.requestId))throw ERROR("UNKNOWN_REQUEST");
   changes.push({kind:"REPLACE",row:deep(row)});
  },
  outbox:readonly?()=>{throw ERROR("READ_ONLY");}: event=>{
   if(!event||typeof event!=="object")throw ERROR("OUTBOX_REQUIRED");
   events.push(deep(event));
  }
 });
}
function make(io){
 if(!io||typeof io.withExclusive!=="function"||
    typeof io.readRows!=="function"||typeof io.appendRow!=="function"||
    typeof io.utcNow!=="function")throw ERROR("IO_ADAPTER_MISSING");
  function read(fn){
  if(typeof fn!=="function")throw ERROR("BAD_CALLBACK");
  // Read consistent snapshot under same exclusive lock, fail-closed.
  return io.withExclusive(()=>{
   const state=decode(io.readRows());
   return fn(safeReader(state,true,[],[]));
  });
 }
  function transaction(fn){
  if(typeof fn!=="function")throw ERROR("BAD_CALLBACK");
  return io.withExclusive(()=>{
   const state=decode(io.readRows());
   const changes=[],pendingEvents=[];
   const result=fn(safeReader(state,false,changes,pendingEvents));
   if(!changes.length){
    if(pendingEvents.length)throw ERROR("ORPHAN_OUTBOX");
    return result; // duplicate status/review -> no second write
   }
   // WorkflowCore currently commits exactly one changed request with exactly
   // one matching event. Anything else is unsafe for the one-row journal.
   if(changes.length!==1||pendingEvents.length!==1)
    throw ERROR("MULTI_CHANGE_UNSUPPORTED");
   const mutation=changes[0],row=mutation.row;
   const current=state.latest.get(row.requestId);
   if(mutation.kind==="CREATE"&&current||
      mutation.kind==="REPLACE"&&!current)
    throw ERROR("STALE_MUTATION");
   if(mutation.kind==="REPLACE"&&
      (row.employeeId!==current.employeeId||
       row.company!==current.company||
       row.kind!==current.kind||
       row.fingerprint!==current.fingerprint||
       current.status!=="PENDING"||
       !["APPROVED","REJECTED"].includes(row.status)))
    throw ERROR("IMMUTABLE_REQUEST_SCOPE");
   const event=pendingEvents[0];ensureEvent(event,row);
   if(mutation.kind==="CREATE"&&event.type==="REVIEWED")
    throw ERROR("INITIAL_EVENT_INVALID");
   if(mutation.kind==="REPLACE"&&event.type!=="REVIEWED")
    throw ERROR("REVIEW_EVENT_REQUIRED");
   const version=(state.versions.get(row.requestId)||0)+1;
   const txId=row.requestId+"__V"+version;
   const utcTime=String(io.utcNow());
   if(!Number.isFinite(Date.parse(utcTime)))throw ERROR("TRUSTED_TIME_INVALID");
   const base=[txId,row.requestId,version,JSON.stringify(row),
     JSON.stringify(event),utcTime,state.lastHash];
   const data=[...base,strHash(base.join("\u001f"))];
   // Every write has an uncertain window: Sheets may persist then throw.
   try{
    io.appendRow(data);
   }catch(_){
    throw ERROR("WRITE_OUTCOME_UNKNOWN");
   }
   try{
    const actual=decode(io.readRows());
    if(!actual.txSeen.has(txId)||
       actual.versions.get(row.requestId)!==version||
       actual.entries!==state.entries+1)
     throw ERROR("READBACK_UNCONFIRMED");
   }catch(_){
    throw ERROR("WRITE_OUTCOME_UNKNOWN");
   }
   return result;
  });
 }
 return Object.freeze({transaction,read,HEADERS});
}
const api=Object.freeze({make,decode,HEADERS});
if(typeof module==="object"&&module.exports)module.exports=api;
else root.V2BatchAppendJournal=api;
})(typeof window!=="undefined"?window:this);


return module.exports;})();
var V2StaffAccess=(function(){var module={exports:{}};
"use strict";
// Candidate only: no endpoint, real accounts, credentials, network or deployment.
// loadBindings and verifyLine must be trusted server adapters, never client fields.
const core=V2StaffCore;
const SUB=/^U[0-9a-f]{32}$/i,ID=/^[A-Za-z0-9_-]{2,40}$/;
const HR=new Set(['HR_PENDING','HR_STATUS','HR_REVIEW']);
function compile(data){
 if(!data||!Array.isArray(data.employees)||!Array.isArray(data.reviewers)||!Array.isArray(data.assignments))throw Error('BINDINGS_INVALID');
 const employees=new Map(),staffBySub=new Map(),reviewers=new Map(),reviewerIds=new Set(),assignments=new Map();
 for(const raw of data.employees){
  const e={...raw};
  if(!ID.test(e.employeeId||'')||typeof e.company!=='string'||!e.company.trim()||typeof e.lineSub!=='string'||e.lineSub!==''&&!SUB.test(e.lineSub)||typeof e.active!=='boolean'||employees.has(e.employeeId)||e.lineSub&&staffBySub.has(e.lineSub))throw Error('EMPLOYEE_BINDING_INVALID');
  employees.set(e.employeeId,e);if(e.lineSub)staffBySub.set(e.lineSub,e);
 }
 for(const raw of data.reviewers){
  const r={...raw};
  if(!ID.test(r.reviewerId||'')||!SUB.test(r.lineSub||'')||typeof r.active!=='boolean'||reviewers.has(r.lineSub)||reviewerIds.has(r.reviewerId)||
     employees.has(r.reviewerId)&&employees.get(r.reviewerId).lineSub!==r.lineSub)throw Error('REVIEWER_BINDING_INVALID');
  reviewers.set(r.lineSub,r);reviewerIds.add(r.reviewerId);
 }
 for(const raw of data.assignments){
  const a={...raw,noticeSubs:Array.isArray(raw.noticeSubs)?[...new Set(raw.noticeSubs)]:null};
  if(!employees.has(a.employeeId)||assignments.has(a.employeeId)||!reviewers.has(a.reviewerSub)||!a.noticeSubs||a.noticeSubs.length>2||a.noticeSubs.some(s=>!SUB.test(s))||employees.get(a.employeeId).lineSub===a.reviewerSub)throw Error('ASSIGNMENT_INVALID');
  assignments.set(a.employeeId,a);
 }
 function staff(sub){const e=staffBySub.get(sub);return e&&e.active?e:null;}
 function reviewer(sub){const r=reviewers.get(sub),e=staffBySub.get(sub);return r&&r.active&&(!e||e.active)?r:null;}
 function visible(sub,row,review){
  if(!row)return false;
  const e=employees.get(row.employeeId);
  if(!e||!e.active||e.company!==row.company)return false;
  if(!review)return !!staff(sub)&&e.lineSub===sub;
  const a=assignments.get(e.employeeId);
  return !!reviewer(sub)&&!!a&&a.reviewerSub===sub&&e.lineSub!==sub;
 }
 return {staff,reviewer,visible,reviewCompanies:sub=>[...new Set([...employees.values()].filter(e=>visible(sub,e,true)).map(e=>e.company))],
  notificationRecipients:row=>{
   const e=employees.get(row.employeeId),a=assignments.get(row.employeeId);
   if(!e||!e.active||e.company!==row.company||!a||!reviewer(a.reviewerSub))throw Error('RECIPIENT_BINDING_INVALID');
   return {employee:e.lineSub,reviewer:a.reviewerSub,noticeSubs:a.noticeSubs.slice()};
  }};
}
function create({verifyLine,loadBindings,store,calendar,clock,flags={}}){
 if(typeof verifyLine!=='function'||typeof loadBindings!=='function'||!store)throw Error('SERVER_ADAPTER_REQUIRED');
  function handle({operation,payload={},credential}={}){
  if(!core.OPERATIONS.includes(operation))return {ok:false,code:'OPERATION_DENIED'};
  if(flags[operation]!==true)return {ok:false,code:'FEATURE_DISABLED'};
  if(!payload||typeof payload!=='object'||Array.isArray(payload))return {ok:false,code:'INVALID_FORM_FIELDS'};
  let verified,policy;
  try{verified=verifyLine(credential);if(!verified||!['VERIFIED_LINE_ID_TOKEN','VERIFIED_LINE_WEBHOOK'].includes(verified.source)||!SUB.test(verified.sub||''))throw Error('AUTH');policy=compile(loadBindings());}
  catch(_){return {ok:false,code:'AUTH_REQUIRED'};}
  const review=HR.has(operation),actor=review?policy.reviewer(verified.sub):policy.staff(verified.sub);
  if(!actor)return {ok:false,code:review?'HR_ONLY':'AUTH_REQUIRED'};
  // Recheck bindings inside every storage transaction/read. Never cache an
  // employee's earlier authorization over a changed supervisor assignment.
  const scoped={};
  for(const mode of ['read','transaction'])scoped[mode]=fn=>store[mode]( tx=>{
   const fresh=compile(loadBindings());
   const allowed=row=>fresh.visible(verified.sub,row,review);
   const staged=new Map();
   const view={find: id=>{const row=staged.get(id)||tx.find(id);return allowed(row)?row:null;},
    list:()=> (tx.list()).filter(allowed)};
   if(mode==='transaction'){
    view.create= row=>{if(!allowed(row))throw Error('SCOPE_DENIED');if(staged.has(row.requestId)||tx.find(row.requestId))throw Error('REQUEST_ID_CONFLICT');const result=tx.create(row);staged.set(row.requestId,row);return result;};
    view.replace= row=>{if(!allowed(row)||!allowed(tx.find(row.requestId)))throw Error('SCOPE_DENIED');const result=tx.replace(row);staged.set(row.requestId,row);return result;};
    view.outbox= event=>{if(!allowed(staged.get(event.requestId)||tx.find(event.requestId)))throw Error('SCOPE_DENIED');return tx.outbox(event);};
   }
   return fn(view);
  });
  let companies=review?policy.reviewCompanies(verified.sub):[actor.company];
  if(review&&operation!=='HR_PENDING'){
   // Read only an authorized original; company is never taken from the phone.
   const row=scoped.read(tx=>tx.find(payload&&payload.requestId));
   if(!row)return {ok:false,code:'NOT_FOUND'};
   companies=[row.company];
  }
  const pending=[];
  for(const company of companies){
   const principal={source:'VERIFIED_SERVER_BINDING',active:true,company,
    employeeId:review?actor.reviewerId:actor.employeeId,role:review?'HR_OWNER':'STAFF'};
   const service=core.create({identity:{verify:()=>principal},store:scoped,calendar,clock,flags});
   const result=service.handle({operation,payload,credential});
   if(operation!=='HR_PENDING'||!result.ok)return result;
   pending.push(...result.pending);
  }
  if(operation==='HR_PENDING'){
   if(Object.keys(payload||{}).length)return {ok:false,code:'INVALID_FORM_FIELDS'};
   return {ok:true,readOnly:true,pending};
  }
  return {ok:false,code:'NOT_FOUND'};
 }
 return Object.freeze({handle});
}
module.exports={compile,create};

return module.exports;})();
var V2StaffTables=(function(){var module={exports:{}};
"use strict";
// Pure table adapter. No Sheets calls; only arrays supplied by a trusted server.
const access=V2StaffAccess;
const HEADERS={employees:['員工ID','姓名','手機後六碼','LINE userId','公司','部門','狀態','可打卡地點'],
 sites:['地點代碼','地點名稱','公司','GPS中心點','容許距離'],
 assignments:['員工ID','員工姓名','通知主管1（userId）','通知主管2（userId）','審核主管（userId)']};
const text=v=>String(v==null?'':v).trim(),SUB=/^U[0-9a-f]{32}$/i;
function rows(table,headers){
 if(!Array.isArray(table)||!Array.isArray(table[0])||JSON.stringify(table[0].map(text))!==JSON.stringify(headers))throw Error('TABLE_HEADERS_INVALID');
 return table.slice(1).filter(r=>r.some(v=>text(v)!==''));
}
function employeeRows(table){
 return rows(table,HEADERS.employees).map(r=>({employeeId:text(r[0]),lineSub:text(r[3]),company:text(r[4]),
  active:text(r[6])===''||text(r[6])==='在職',allowedCodes:text(r[7]).split(/[,，、\/\s]+/).filter(Boolean)}));
}
function parse(tables,{externalReviewers=[]}={}){
 const employees=employeeRows(tables.employees);
 // Unbound employees are retained for uniqueness checks but cannot sign in.
 const bySub=new Map(employees.filter(e=>e.lineSub).map(e=>[e.lineSub,e]));
 const sites=[],codes=new Set();
 for(const r of rows(tables.sites,HEADERS.sites)){
  const code=text(r[0]),coord=text(r[3]).replace(/^\(/,'').replace(/\)$/,'').split(',').map(text);
  const numeric=/^-?(?:\d+(?:\.\d*)?|\.\d+)$/;
  const lat=Number(coord[0]),lng=Number(coord[1]),rawRadius=text(r[4])===''?50:Number(r[4]);
  if(!code||codes.has(code)||coord.length!==2||!coord.every(s=>numeric.test(s))||!Number.isFinite(lat)||!Number.isFinite(lng)||Math.abs(lat)>90||Math.abs(lng)>180||lat===0&&lng===0||!Number.isFinite(rawRadius)||rawRadius<=0)throw Error('SITE_CONFIG_INVALID');
  codes.add(code);sites.push({code,name:text(r[1]),company:text(r[2]),lat,lng,radius:Math.min(rawRadius,50),configuredRadius:rawRadius});
 }
 for(const e of employees)if(e.active&&e.allowedCodes.some(c=>!codes.has(c)))throw Error('EMPLOYEE_SITE_UNKNOWN');
 const external=new Map();
 for(const r of externalReviewers){if(!SUB.test(r.lineSub||'')||external.has(r.lineSub))throw Error('EXTERNAL_REVIEWER_INVALID');external.set(r.lineSub,{...r});}
 const reviewers=new Map(),assignments=[];
 for(const r of rows(tables.assignments,HEADERS.assignments)){
  const reviewerSub=text(r[4]),employeeId=text(r[0]),noticeSubs=[text(r[2]),text(r[3])].filter(Boolean);
  // A missing approver stays unassigned, rather than granting broad HR access.
  if(!reviewerSub){if(noticeSubs.length)throw Error('APPROVER_MISSING');continue;}
  const e=bySub.get(reviewerSub),reviewer=e?{reviewerId:e.employeeId,lineSub:e.lineSub,active:e.active}:external.get(reviewerSub);
  if(!reviewer)throw Error('APPROVER_BINDING_MISSING');
  reviewers.set(reviewerSub,reviewer);assignments.push({employeeId,reviewerSub,noticeSubs});
 }
 const bindings={employees,reviewers:[...reviewers.values()],assignments};
 access.compile(bindings); // Includes global IDs, repeated bindings and self-review.
 return {bindings,sites};
}
function nearest(employee,sites,lat,lng){
 const allowed=employee.allowedCodes||[];
 const candidates=sites.filter(s=>allowed.length?allowed.includes(s.code):!s.company||s.company===employee.company);
 const rad=Math.PI/180;
 return candidates.map(s=>{const a=(lat-s.lat)*rad,b=(lng-s.lng)*rad;
  const h=Math.sin(a/2)**2+Math.cos(s.lat*rad)*Math.cos(lat*rad)*Math.sin(b/2)**2;
  return {...s,distance:6371000*2*Math.asin(Math.min(1,Math.sqrt(h)))};
 }).sort((a,b)=>a.distance-b.distance)[0]||null;
}
module.exports={HEADERS,parse,nearest,employeeRows};

return module.exports;})();
var V2StaffLegacyClocks=(function(){var module={exports:{}};
"use strict";
// Read-only legacy normal cards. Never consumes leave or missed applications.
const HEADERS=['時間戳記','日期','時間','員工ID','姓名','類型','地點代碼','地點名稱','GPS','備註','來源'];
function parse(tables,employees,month){
 const roster=new Map(employees.map(e=>[e.employeeId,e])),found=new Map();
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))throw Error('LEGACY_MONTH_INVALID');
 for(const table of tables){
  if(!Array.isArray(table)||![HEADERS,HEADERS.concat('出勤段次')].some(h=>JSON.stringify(table[0])===JSON.stringify(h)))throw Error('LEGACY_CLOCK_SCHEMA_INVALID');
  for(const r of table.slice(1)){
   const e=roster.get(String(r[3]||''));if(!e||String(r[10])!=='LINE')continue;
   const date=String(r[1]||'').replaceAll('/','-'),time=String(r[2]||'');if(date.slice(0,7)!==month)continue;
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time)||!['上班','下班'].includes(r[5])||!/^\s*-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?\s*$/.test(String(r[8]||'')))throw Error('LEGACY_CLOCK_ROW_INVALID');
   const coords=String(r[8]).split(',').map(Number);if(Math.abs(coords[0])>90||Math.abs(coords[1])>180)throw Error('LEGACY_CLOCK_ROW_INVALID');
   const id='V2_LEGACY_'+e.employeeId+'_'+date.replaceAll('-','')+'_'+time.replaceAll(':','')+'_'+(r[5]==='上班'?'IN':'OUT');
   const utc=String(r[0]||'');if(!Number.isFinite(Date.parse(utc)))throw Error('LEGACY_TIMESTAMP_INVALID');
   const m=String(r[9]||'').match(/距離[：:]\s*(\d+(?:\.\d+)?)\s*公尺/);
   const row={requestId:id,kind:'CLOCK',employeeId:e.employeeId,company:e.company,date,time,type:r[5],source:'LINE',legacy:true,siteCode:String(r[6]||''),siteName:String(r[7]||''),distanceMeters:m?Number(m[1]):null,accuracyMeters:null,utcTime:utc};
   const old=found.get(id);if(old&&JSON.stringify(old)!==JSON.stringify(row))throw Error('LEGACY_CLOCK_CONFLICT');found.set(id,row);
  }
 }
 return [...found.values()];
}
module.exports={HEADERS,parse};

return module.exports;})();
var V2StaffClock=(function(){var module={exports:{}};
// ISOLATED SHIFT CANDIDATE: not deployed, no real LINE or Google calls.
"use strict";
// Candidate normal-clock service. No public route, GPS hardware or real storage.
const tables=V2StaffTables,access=V2StaffAccess;
const OPS=['GPS_CLOCK','GPS_STATUS','MY_CLOCKS','CLOCK_POLICY'],TYPES=['上班','下班','中途離開','返回'],REQ=/^[A-Za-z0-9_-]{12,80}$/;
const error=code=>({ok:false,code});
const summary=r=>({requestId:r.requestId,kind:'CLOCK',date:r.date,time:r.time,type:r.type,source:r.source,shiftCode:r.shiftCode||null,segment:r.segment||1});
function create({verifyLine,loadTables,normalStore,clock,flags={},shiftEligibleIds=[]}){
 if(!Array.isArray(shiftEligibleIds)||new Set(shiftEligibleIds).size!==shiftEligibleIds.length||shiftEligibleIds.some(x=>typeof x!=='string'||!x))throw Error('SHIFT_CONFIG_INVALID');
 const eligibleIds=new Set(shiftEligibleIds);
  function handle({operation,args={},credential}={}){
  if(!OPS.includes(operation))return error('OPERATION_DENIED');
  if(flags[operation]!==true)return error('FEATURE_DISABLED');
  const allowed=operation==='MY_CLOCKS'?['month']:operation==='CLOCK_POLICY'?[]:operation==='GPS_STATUS'?['requestId','type']:['requestId','type','lat','lng','accuracy','capturedAt','shiftCode','missingAfter','expectedDate'];
  if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!allowed.includes(k)))return error('INVALID_FORM_FIELDS');
  if(!['MY_CLOCKS','CLOCK_POLICY'].includes(operation)&&(!REQ.test(args.requestId||'')||!TYPES.includes(args.type)))return error('CLOCK_INPUT_INVALID');
  let identity;
  try{identity=verifyLine(credential);if(!identity||identity.source!=='VERIFIED_LINE_ID_TOKEN'||!/^U[0-9a-f]{32}$/i.test(identity.sub||''))throw Error('AUTH');}
  catch(_){return error('AUTH_REQUIRED');}
  try{return normalStore[operation==='GPS_CLOCK'?'transaction':'read']( tx=>{
   const data=loadTables(),policy=access.compile(data.bindings),employee=policy.staff(identity.sub);
   if(!employee)return error('AUTH_REQUIRED');
   const now=clock.now();
   if(!now||!Number.isFinite(now.epochMs)||!/^\d{4}-\d{2}-\d{2}$/.test(now.date)||!/^\d{2}:\d{2}:\d{2}$/.test(now.time)||!now.utc)throw Error('CLOCK_CONFIG_INVALID');
   const queryMonth=operation==='MY_CLOCKS'?(args.month===undefined?now.date.slice(0,7):args.month):null;
   if(operation==='MY_CLOCKS'){
    if(typeof queryMonth!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(queryMonth))return error('MONTH_INVALID');
    if(!V2StaffCore.months(now.date).includes(queryMonth))return error('MONTH_OUT_OF_RANGE');
   }
   const displayed=tx.list(employee),rows=operation==='MY_CLOCKS'?displayed:(tx.sequenceList?tx.sequenceList(employee,displayed):displayed);
   if(rows.some(r=>r.kind!=='CLOCK'||!['GPS','LINE','ADMIN','NFC'].includes(r.source)||(r.source==='NFC'&&!NfcRecordEvidence.valid(r))||!TYPES.includes(r.type)))throw Error('NORMAL_LEDGER_INVALID');
   const mine=rows.filter(r=>r.employeeId===employee.employeeId&&staffCompanyCompatible_(employee,r));
   const eligible=eligibleIds.has(employee.employeeId);
   const today=mine.filter(r=>r.date===now.date).sort((a,b)=>a.time.localeCompare(b.time));
   const last=today[today.length-1],ins=today.filter(r=>r.type==='上班');
   const outside=last&&last.type==='中途離開';
   if(ins.length>1)throw Error('NORMAL_DUPLICATE');
   if(operation==='CLOCK_POLICY'){
    const hasClockInRequest=!ins.length&&(!last||last.type!=='下班')&&!!tx.hasClockInRequest?.(employee,now.date);
    const allowedClockTypes=last&&last.type==='下班'?[]:!ins.length?
      (last?(hasClockInRequest?['下班']:[]):hasClockInRequest?['上班','下班']:['上班']):outside?['返回']:['中途離開','下班'];
    return {ok:true,readOnly:true,date:now.date,choiceRequired:eligible,
      shifts:eligible?['STANDARD','EARLY']:['STANDARD'],todayShift:ins.length?ins[0].shiftCode||null:null,
      clockInRecorded:ins.length===1,hasClockInRequest,allowedClockTypes};
   }
   if(operation==='MY_CLOCKS'){
    const month=queryMonth,days=new Map();
    for(const row of mine.filter(r=>r.date.slice(0,7)===month).sort((a,b)=>a.time.localeCompare(b.time))){
     const day=days.get(row.date)||{date:row.date,clockIn:'',clockOut:'',segments:[]};
     const i=(row.segment||1)-1;
     const segment=day.segments[i]||{start:'',end:''};
     if(row.type==='上班'||row.type==='返回')segment.start=segment.start||row.time;
     else segment.end=row.time;
     day.segments[i]=segment;
     if(row.type==='上班')day.clockIn=day.clockIn||row.time;
     if(row.type==='下班')day.clockOut=row.time;
     days.set(row.date,day);
    }
    return {ok:true,readOnly:true,month,days:[...days.values()].sort((a,b)=>a.date.localeCompare(b.date))};
   }
   const originals=rows.filter(r=>r.requestId===args.requestId);
   if(originals.length>1)throw Error('NORMAL_DUPLICATE');
   if(originals.length){
    const original=originals[0];
    if(original.employeeId!==employee.employeeId||!staffCompanyCompatible_(employee,original))return error(operation==='GPS_STATUS'?'NOT_FOUND':'REQUEST_ID_CONFLICT');
    if(original.type!==args.type)return error('REQUEST_ID_CONFLICT');
    if(args.shiftCode!==undefined&&args.shiftCode!==(original.shiftCode||'STANDARD'))return error('REQUEST_ID_CONFLICT');
    return {ok:true,readOnly:operation==='GPS_STATUS',duplicate:true,request:summary(original)};
   }
   if(operation==='GPS_STATUS')return error('NOT_FOUND');
   // Old clients remain compatible; new clients bind a fresh GPS operation to its verified policy day.
   // Resolve an already saved original above before applying any new-write date guard.
   if(args.expectedDate!==undefined){
    if(typeof args.expectedDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(args.expectedDate)||!Number.isFinite(Date.parse(args.expectedDate+'T00:00:00Z'))||new Date(args.expectedDate+'T00:00:00Z').toISOString().slice(0,10)!==args.expectedDate)return error('CLOCK_INPUT_INVALID');
    if(args.expectedDate!==now.date)return error('CLOCK_DAY_CHANGED');
   }
   if(!Number.isFinite(args.capturedAt)||args.capturedAt<now.epochMs-120000||args.capturedAt>now.epochMs+15000)return error('GPS_EXPIRED');
   if(typeof args.lat!=='number'||typeof args.lng!=='number'||!Number.isFinite(args.lat)||!Number.isFinite(args.lng)||Math.abs(args.lat)>90||Math.abs(args.lng)>180)return error('GPS_INVALID');
   if(typeof args.accuracy!=='number'||!Number.isFinite(args.accuracy)||args.accuracy<=0||args.accuracy>150)return error('GPS_ACCURACY');
   const site=tables.nearest(employee,data.sites,args.lat,args.lng);
   if(!site)return error('SITE_NOT_FOUND');
   if(site.distance>site.radius)return error('OUT_OF_RANGE');
   const type=args.type;
   if(today.some(r=>r.time>=now.time))return error('CLOCK_ORDER_INVALID');
   if(last&&last.type==='下班')return error('CLOCK_DAY_CLOSED');
   if(type==='上班'&&last)return error('CLOCK_ALREADY_STARTED');
   const checkoutWithRequest=type==='下班'&&!ins.length&&!!tx.hasClockInRequest?.(employee,now.date);
   if(type!=='上班'&&!ins.length&&!checkoutWithRequest)return error('CLOCK_START_REQUIRED');
   if(type==='返回'&&!outside)return error('CLOCK_LEAVE_REQUIRED');
   if((type==='中途離開'||type==='下班')&&outside)return error('CLOCK_RETURN_REQUIRED');
   if(args.missingAfter!==undefined)return error('CLOCK_STATE_CHANGED');
   const segment=last?(last.segment||1)+(type==='返回'?1:0):1;
   // Preserve the existing one-minute duplicate rule, even across punch types.
   if(mine.some(r=>r.date===now.date&&r.time.slice(0,5)===now.time.slice(0,5)))return error('SAME_MINUTE');
   if(eligible&&operation==='GPS_CLOCK'&&args.type==='上班'&&flags.SHIFT_DRAIN)return error('SHIFT_ROLLOUT_PAUSED');
   let selectedShift='STANDARD';
   if(args.shiftCode!==undefined&&!['STANDARD','EARLY'].includes(args.shiftCode))return error('SHIFT_INVALID');
   if(!eligible&&args.shiftCode!==undefined&&args.shiftCode!=='STANDARD')return error('SHIFT_NOT_ALLOWED');
   if(eligible){
    if(args.type==='上班'||checkoutWithRequest){
     if(args.shiftCode===undefined)return error('SHIFT_REQUIRED');
     selectedShift=args.shiftCode;
    }else{
     if(ins.length!==1||!['STANDARD','EARLY'].includes(ins[0].shiftCode))return error('SHIFT_IN_NOT_CONFIRMED');
     selectedShift=ins[0].shiftCode;
     if(args.shiftCode!==undefined&&args.shiftCode!==selectedShift)return error('SHIFT_MISMATCH');
    }
   }
   const row={segment,shiftCode:selectedShift,requestId:args.requestId,kind:'CLOCK',employeeId:employee.employeeId,company:employee.company,date:now.date,time:now.time,
    type:args.type,source:'GPS',siteCode:site.code,siteName:site.name,distanceMeters:Math.round(site.distance),accuracyMeters:Math.round(args.accuracy),utcTime:now.utc};
   tx.create(row);
   return {ok:true,duplicate:false,request:summary(row)};
  });}catch(_){return {ok:false,code:'UNKNOWN',persisted:null};}
 }
 return Object.freeze({handle});
}
module.exports={create};

return module.exports;})();
var V2StaffExport=(function(){var module={exports:{}};
"use strict";
// Offline administrator export only. No network, credentials, or source writes.
const journal=V2StaffJournal;
const layout={HEADERS:{"clock":["時間戳記","日期","時間","員工ID","姓名","類型","地點代碼","地點名稱","GPS","備註","來源","出勤段次"],"leaves":["申請單號","員工ID","姓名","假別","開始日期","結束日期","天數/時數","原因","狀態","申請時間","審核人","審核時間"],"missing":["申請單號","員工ID","姓名","日期","公司","班別","時間","原因","狀態","申請時間","審核人","審核時間","核定打卡時間"]},localTimestamp:function localTimestamp(utc){
 if(!/^\d{4}-\d{2}-\d{2}T/.test(String(utc))||!Number.isFinite(Date.parse(utc)))
  throw Error("TRUSTED_LEDGER_TIMESTAMP_REQUIRED");
 return new Date(Date.parse(utc)+8*3600000).toISOString().slice(0,19).replace("T"," ").replaceAll("-","/");
}};
const csv=function csv(table){
 return "\ufeff"+table.map(row=>row.map(value=>{
  let text=String(value??"");
  // Quoting alone does not stop Excel from evaluating employee-entered formulas.
  if(/^[\s]*[=+@-]/.test(text)||/^[\t\r]/.test(text))text="'"+text;
  return '"'+text.replace(/"/g,'""')+'"';
 }).join(",")).join("\r\n")+"\r\n";
};
const STATUS={PENDING:'待審核',APPROVED:'核准',REJECTED:'駁回'};
function tables(snapshot,{employees,reviewers=[]}={}){
 if(!snapshot||!Array.isArray(snapshot.ledger)||JSON.stringify(snapshot.ledger[0])!==JSON.stringify(journal.HEADERS)||!Array.isArray(snapshot.normal)||!Array.isArray(employees))throw Error('EXPORT_INPUT_INVALID');
 const roster=new Map(),names=new Map();
 for(const e of employees){
  if(!e||!e.employeeId||!e.company||typeof e.name!=='string'||!e.name.trim()||roster.has(e.employeeId))throw Error('EXPORT_ROSTER_INVALID');
  roster.set(e.employeeId,e);names.set(e.employeeId,e.name);
 }
 for(const r of reviewers){if(!r||!r.reviewerId||!r.name||names.has(r.reviewerId)&&names.get(r.reviewerId)!==r.name)throw Error('EXPORT_REVIEWER_INVALID');names.set(r.reviewerId,r.name);}
 const state=journal.decode(snapshot.ledger.slice(1)),first=new Map(),last=new Map();
 for(const e of snapshot.ledger.slice(1)){if(!first.has(e[1]))first.set(e[1],e[5]);last.set(e[1],e[5]);}
 const result=Object.fromEntries(Object.entries(layout.HEADERS).map(([k,v])=>[k,[v.slice()]]));
 function employee(row){const e=roster.get(row.employeeId);if(!e||!staffCompanyCompatible_(e,row))throw Error('EXPORT_EMPLOYEE_COMPANY_MISMATCH');return e;}
 const used=new Set(),daily=new Set();
 for(const row of snapshot.normal){
  const e=employee(row),key=[row.employeeId,row.date,row.type,row.time].join('|');
  if(row.kind!=='CLOCK'||!(row.source==='GPS'||NfcRecordEvidence.valid(row)||row.source==='LINE'&&row.legacy===true)||!['上班','下班','中途離開','返回'].includes(row.type)||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(row.time)||!row.requestId||used.has(row.requestId)||daily.has(key)||!(row.source==='LINE'&&row.legacy===true&&row.distanceMeters===null||NfcRecordEvidence.valid(row))&&(!Number.isFinite(row.distanceMeters)||row.distanceMeters<0))throw Error('EXPORT_NORMAL_INVALID');
  used.add(row.requestId);daily.add(key);
  result.clock.push([layout.localTimestamp(row.utcTime),row.date.replaceAll('-','/'),row.time,e.employeeId,e.name,row.type,row.siteCode||'',row.siteName||'','',row.distanceMeters===null?'':'距離：'+row.distanceMeters+'公尺',row.source,row.segment||'']);
 }
 for(const row of state.latest.values()){
  const e=employee(row),body=row.body||{},status=STATUS[row.status];
  if(!status||!['LEAVE','MISSING'].includes(row.kind)||used.has(row.requestId))throw Error('EXPORT_REQUEST_INVALID');
  used.add(row.requestId);
  let reviewer='',reviewed='';
  if(row.status!=='PENDING'){reviewer=names.get(row.reviewedBy);if(!reviewer)throw Error('EXPORT_REVIEWER_UNMAPPED');reviewed=layout.localTimestamp(last.get(row.requestId));}
  const submitted=layout.localTimestamp(first.get(row.requestId));
  function date(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))throw Error('EXPORT_DATE_INVALID');return s.replaceAll('-','/');}
  if(row.kind==='LEAVE'){
   let quantity;
   if(body.unit==='DAY'){
    if(body.settlement==='OFFLINE_HR'&&body.workingDays===null&&Number.isInteger(body.requestedCalendarDays)&&body.requestedCalendarDays>=1)quantity='全天';
    else{if(!Number.isInteger(body.workingDays)||body.workingDays<1)throw Error('EXPORT_WORKDAYS_UNVERIFIED');quantity=body.workingDays+'天';}
   }
   else if(body.unit==='HOURS'&&/^\d{2}:\d{2}$/.test(body.fromTime)&&/^\d{2}:\d{2}$/.test(body.toTime))quantity=body.fromTime+'-'+body.toTime;
   else throw Error('EXPORT_LEAVE_UNIT_INVALID');
   result.leaves.push([row.requestId,e.employeeId,e.name,body.leaveType,date(body.startDate),date(body.endDate),quantity,body.reason||'',status,submitted,reviewer,reviewed]);
  }else{
   if(!['上班','下班','中途離開','返回'].includes(body.type)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time))throw Error('EXPORT_MISSING_INVALID');
   result.missing.push([row.requestId,e.employeeId,e.name,date(body.date),e.company,body.type,body.time,body.reason||'',status,submitted,reviewer,reviewed,row.status==='APPROVED'?date(body.date)+' '+body.time:'']);
  }
 }
 return {tables:result,normalCount:result.clock.length-1,leaveCount:result.leaves.length-1,missingCount:result.missing.length-1,excelProgramValidated:false};
}
module.exports={tables,csv};

return module.exports;})();

function staffCompanyCompatible_(employee,row){
 if(!employee||!row||employee.employeeId!==row.employeeId)return false;
 if(employee.company===row.company)return true;
 if(employee.company!=='昱鈦'||typeof STAFF_COMPANY_ORIGINALS_==='undefined')return false;
 var expected=STAFF_COMPANY_ORIGINALS_[row.requestId];
 return !!expected&&JSON.stringify(expected)===JSON.stringify([
  row.employeeId,row.company,row.kind,row.date,row.time,row.siteCode,row.source]);
}

function staffBook_(cfg){var b=SpreadsheetApp.openById(cfg.target);if(b.getName()!==(cfg.unified?'LINE打卡系統':'YC_ATTENDANCE_V2_STAFF_LIVE'))throw Error('STAFF_DATA_BOOK_INVALID');return b;}
function staffSheet_(book,name,headers){var sh=book.getSheetByName(name);if(!sh||sh.getLastColumn()!==headers.length||JSON.stringify(sh.getRange(1,1,1,headers.length).getValues()[0])!==JSON.stringify(headers))throw Error('STAFF_SCHEMA_INVALID');return sh;}
function staffTables_(cfg){
 if(cfg._clockRequestTables)return cfg._clockRequestTables;
 var b=SpreadsheetApp.openById(cfg.source);if(b.getName()!=='LINE打卡系統')throw Error('STAFF_SOURCE_INVALID');
 var raw={};[['employees','員工資料'],['assignments','審核通知名單'],['sites','上班地點']].forEach(function(pair){var sh=b.getSheetByName(pair[1]);if(!sh)throw Error('STAFF_SCHEMA_INVALID');var values=sh.getDataRange().getValues();if(!values.length||JSON.stringify(values[0])!==JSON.stringify(V2StaffTables.HEADERS[pair[0]]))throw Error('STAFF_SCHEMA_INVALID');raw[pair[0]]=values;});
 var data=V2StaffTables.parse(raw);
 if(data.bindings.employees.some(function(e){return e.employeeId==='TEST001'||e.company==='TEST_CO';}))throw Error('STAFF_TEST_DATA_FORBIDDEN');
 if(cfg._clockRequestMemo){cfg._clockRequestTables=data;cfg._clockRequestRoster=raw.employees.slice(1).filter(function(r){return String(r[0]||'').trim();}).map(function(r){return {employeeId:String(r[0]).trim(),company:String(r[4]).trim(),name:String(r[1]).trim()};});}
 return data;
}
function staffLock_(fn,timing){if(timing&&timing._nfcExclusiveLease===true)return fn();var l=LockService.getScriptLock(),start=Date.now();if(!l.tryLock(15000)){if(timing)timing.lockWaitMs=(timing.lockWaitMs||0)+Date.now()-start;throw Error('STAFF_BUSY');}var acquired=Date.now();if(timing)timing.lockWaitMs=(timing.lockWaitMs||0)+acquired-start;try{return fn();}finally{if(timing)timing.lockHeldMs=(timing.lockHeldMs||0)+Date.now()-acquired;l.releaseLock();}}
function staffCanWrite_(cfg){
 var p=PropertiesService.getScriptProperties(),start=Date.parse(p.getProperty('STAFF_START_UTC')||'');
 return cfg.enabled&&p.getProperty('STAFF_WRITE_ENABLED')==='enabled'&&Number.isFinite(start)&&Date.now()>=start&&p.getProperty('STAFF_LEGACY_CUTOVER_CONFIRMED')==='yes';
}
function staffCheckRow_(row,data){var e=data.bindings.employees.filter(function(x){return x.employeeId===row.employeeId;});if(e.length!==1||!staffCompanyCompatible_(e[0],row)||row.employeeId==='TEST001'||!/^V2_[A-Za-z0-9_-]{8,76}$/.test(row.requestId||'')||/^V2_(OLD|LEGACY)_/.test(row.requestId))throw Error('STAFF_ROW_INVALID');}
function staffNormal_(cfg,book){
 var sh;
 function run(write,fn){var execute=function(){
  sh=staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']);
  if(cfg._clockRequestMemo)cfg._clockNormalSheet=sh;
  // Request-local snapshots exist only while this exclusive lock is held.
  var data=null,legacy=null,normal=null;
  function read(){
   if(!data)data=staffTables_(cfg);
   if(normal===null){var count=sh.getLastRow()-1;
    var raw=cfg._clockReadScope?staffClockScopedNormalRows_(sh,cfg._clockReadScope):count>0?sh.getRange(2,1,count,3).getValues():[];
    normal=raw.map(function(r){var x=JSON.parse(r[1]);staffCheckRow_(x,data);if(x.requestId!==r[0]||x.kind!=='CLOCK'||!(x.source==='GPS'||NfcRecordEvidence.valid(x)))throw Error('STAFF_NORMAL_INVALID');return x;});
   }
   if(legacy===null)legacy=cfg._clockReadScope?staffLegacyClocksDay_(cfg,data,cfg._clockReadScope.date):staffLegacyClocks_(cfg,data);
   return normal.concat(legacy);
  }
  function hasClockInRequest(employee,date){
   // Read the latest request state inside the checkout lock, without acquiring it twice.
   var journal=staffSheet_(book,'V2_申請流水',V2StaffJournal.HEADERS),count=journal.getLastRow()-1;
   if(count<=0)return false;
   var latest=V2StaffJournal.decode(journal.getRange(2,1,count,8).getValues()).latest;
   for(var row of latest.values()){
    if(row.kind==='MISSING'&&row.employeeId===employee.employeeId&&staffCompanyCompatible_(employee,row)&&
     row.body.type==='上班'&&row.body.date===date&&['PENDING','APPROVED'].includes(row.status))return true;
   }
   return false;
  }
  return fn({originals:read,nfcOriginals:function(){return staffNfcOriginalRows_(cfg,sh);},list:function(employee){return staffMaintClockRows_(cfg,book,read(),employee&&cfg._clockReadScope?{employeeId:employee.employeeId,date:cfg._clockReadScope.date}:null);},sequenceList:function(employee,rows){return staffMaintSequence_(cfg,book,rows,employee);},hasClockInRequest:hasClockInRequest,create:function(x){
   if(!write||!staffCanWrite_(cfg))throw Error('STAFF_WRITE_DISABLED');
   if(cfg._nfcScopedRead)staffNfcAssertReadDay_(cfg);
   staffCheckRow_(x,staffTables_(cfg));
   if(x.kind!=='CLOCK'||!(x.source==='GPS'||NfcRecordEvidence.valid(x))||read().some(function(r){return r.requestId===x.requestId;}))throw Error('STAFF_NORMAL_INVALID');
   var rowIndex=sh.getLastRow()+1,serialized=JSON.stringify(x),utc=new Date().toISOString();
   sh.getRange(rowIndex,1,1,3).setValues([[x.requestId,serialized,utc]]);SpreadsheetApp.flush();
   var saved=sh.getRange(rowIndex,1,1,3).getValues()[0];
   if(saved[0]!==x.requestId||saved[1]!==serialized||saved[2]!==utc)throw Error('STAFF_READBACK_UNKNOWN');
   normal.push(JSON.parse(serialized));cfg._clockWrittenNormal={row:JSON.parse(serialized),serialized:serialized,rowIndex:rowIndex};
  }});
 };return write?staffLock_(execute,cfg._clockTiming):execute();}
 return {read:function(fn){return run(false,fn);},transaction:function(fn){return run(true,fn);}};
}
function staffLegacyClocks_(cfg,data){
 var b=SpreadsheetApp.openById(cfg.source),month=cfg._clockHistoryMonth||Utilities.formatDate(new Date(),'Asia/Taipei','yyyy-MM'),tables=[];
 var start=Date.parse(month+'-01T00:00:00+08:00'),parts=month.split('-').map(Number),end=Date.UTC(parts[0],parts[1],1)-8*3600000;
 var ids=new Set(data.bindings.employees.map(function(e){return e.employeeId;}));
 ['打卡紀錄','打卡紀錄_歷史'].forEach(function(name){var sh=b.getSheetByName(name);if(!sh){if(name==='打卡紀錄')throw Error('STAFF_LEGACY_CLOCK_MISSING');return;}
  var values=sh.getDataRange().getValues();values.slice(1).forEach(function(r){
   // The legacy parser consumes only roster-matched LINE cards in this month.
   // Avoid converting every GPS projection and every older month on each punch.
   if(String(r[10])!=='LINE'||!ids.has(String(r[3]||'')))return;
   if(r[1] instanceof Date){var ms=r[1].getTime();if(!Number.isFinite(ms))throw Error('LEGACY_CLOCK_ROW_INVALID');if(ms<start||ms>=end)return;r[1]=Utilities.formatDate(r[1],'Asia/Taipei','yyyy-MM-dd');}
   if(String(r[1]||'').replaceAll('/','-').slice(0,7)!==month)return;
   if(r[0] instanceof Date)r[0]=r[0].toISOString();
   if(r[2] instanceof Date)r[2]=Utilities.formatDate(r[2],'Asia/Taipei','HH:mm:ss');
  });tables.push(values);});
 return V2StaffLegacyClocks.parse(tables,data.bindings.employees,month);
}
function staffClockViewRowsEqual_(a,b){
 if(!a||!b||a.length!==12||b.length!==12)return false;
 function value(v,i){
  if(v===null||v===undefined)return '';
  if(v instanceof Date){
   if(!Number.isFinite(v.getTime()))return 'INVALID_DATE';
   return Utilities.formatDate(v,'Asia/Taipei',i===0?'yyyy-MM-dd HH:mm:ss':i===1?'yyyy-MM-dd':'HH:mm:ss');
  }
  var s=String(v);
  if(i===0||i===1){var m=s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);if(m)return m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0')+(i===0&&m[4]!==undefined?' '+m[4].padStart(2,'0')+':'+m[5]+':'+(m[6]||'00'):'');}
  if(i===2){var t=s.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);if(t)return t[1].padStart(2,'0')+':'+t[2]+':'+(t[3]||'00');}
  return s;
 }
 return a.every(function(v,i){return value(v,i)===value(b[i],i);});
}
function staffProjectBaseViews_(cfg,book,onlyClock,skipClock){
 if(onlyClock&&skipClock)throw Error('VIEW_OPERATION_INVALID');
 return staffLock_(function(){if(!staffCanWrite_(cfg))throw Error('STAFF_PROJECTION_DISABLED');var source=SpreadsheetApp.openById(cfg.source),data=staffTables_(cfg),roster=cfg._clockRequestRoster||source.getSheetByName('員工資料').getDataRange().getValues().slice(1).filter(function(r){return String(r[0]||'').trim();}).map(function(r){return {employeeId:String(r[0]).trim(),company:String(r[4]).trim(),name:String(r[1]).trim()};});
  var j=onlyClock?null:staffSheet_(book,'V2_申請流水',V2StaffJournal.HEADERS),n=skipClock?null:onlyClock&&cfg._clockNormalSheet||staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']);
  var snapshot={ledger:onlyClock?[V2StaffJournal.HEADERS]:j.getDataRange().getValues(),normal:!skipClock&&n.getLastRow()>1?n.getRange(2,1,n.getLastRow()-1,3).getValues().map(function(r){return JSON.parse(r[1]);}):[]};
  // These downloadable views cover NEW service records. Legacy stays read-only
  // in its original file and is queried by the employee bridge, never copied.
  var result=V2StaffExport.tables(snapshot,{employees:roster});
  var normalizers=staffProjectionNormalizers_();var plans=[['clock','打卡紀錄'],['leaves','請假申請'],['missing','補打卡申請']].filter(function(pair){return (!onlyClock||pair[0]==='clock')&&(!skipClock||pair[0]!=='clock');}).map(function(pair){var rows=result.tables[pair[0]],sh=book.getSheetByName(pair[1]);if(!sh){if(cfg.unified)throw Error('UNIFIED_VIEW_MISSING');sh=book.insertSheet(pair[1]);}var existing=sh.getLastRow()?sh.getDataRange().getValues():[];var expandClock=pair[0]==='clock'&&existing.length&&JSON.stringify(existing[0])===JSON.stringify(rows[0].slice(0,11));if(expandClock){
   existing=existing.map(function(r,i){return r.concat(i===0?rows[0][11]:'');});
  }if(cfg.unified)rows=staffLeaveVoidMerge_(cfg,book,existing,rows,pair[0],normalizers);if(sh.getLastRow()>rows.length&&!cfg._maintProjectionMayShrink)throw Error('STAFF_PROJECTION_SHRINK_REQUIRES_REVIEW');if(sh.getLastRow()&&!expandClock&&JSON.stringify(sh.getRange(1,1,1,rows[0].length).getValues()[0])!==JSON.stringify(rows[0]))throw Error('STAFF_PROJECTION_SCHEMA_INVALID');return {sheet:sh,rows:rows,existing:existing,expandClock:expandClock,clearTail:Math.max(0,sh.getLastRow()-rows.length)};});plans.forEach(function(plan){if(plan.expandClock)plan.sheet.getRange(1,12).setValue(plan.rows[0][11]);if(!cfg.unified){plan.sheet.getRange(1,1,plan.rows.length,plan.rows[0].length).setValues(plan.rows);return;}plan.rows.forEach(function(row,i){if(i<plan.existing.length&&(JSON.stringify(row)===JSON.stringify(plan.existing[i])||(onlyClock&&i>0&&staffClockViewRowsEqual_(row,plan.existing[i]))))return;plan.sheet.getRange(i+1,1,1,row.length).setValues([row]);});if(plan.clearTail)plan.sheet.getRange(plan.rows.length+1,1,plan.clearTail,plan.rows[0].length).clearContent();});SpreadsheetApp.flush();return {normal:result.normalCount,leaves:result.leaveCount,missing:result.missingCount};
 },cfg._clockTiming);
}
function staffProjectionNormalizers_(){
 var dates=new Map(),times=new Map(),stats={dateFormats:0,timeFormats:0};
 function format(v,cache,pattern,counter){var key=v.getTime();if(!Number.isFinite(key))throw Error('PROJECTION_DATE_INVALID');if(!cache.has(key)){cache.set(key,Utilities.formatDate(v,'Asia/Taipei',pattern));stats[counter]++;}return cache.get(key);}
 return {date:function(v){return format(v,dates,'yyyy-MM-dd','dateFormats');},time:function(v){return format(v,times,'HH:mm:ss','timeFormats');},stats:stats};
}
function staffProjectSavedClock_(cfg,book,id){
 var saved=cfg._clockWrittenNormal;if(!saved||saved.row.requestId!==id||saved.serialized!==JSON.stringify(saved.row))throw Error('CLOCK_SAVED_ORIGINAL_REQUIRED');
 if(cfg._clockProjectionCommitted===id)return {single:true,duplicate:true};
 return staffLock_(function(){
  if(!staffCanWrite_(cfg))throw Error('STAFF_PROJECTION_DISABLED');var row=saved.row;staffCheckRow_(row,staffTables_(cfg));
  var roster=cfg._clockRequestRoster;if(!roster)throw Error('CLOCK_ROSTER_UNCONFIRMED');
  var exported=V2StaffExport.tables({ledger:[V2StaffJournal.HEADERS],normal:[row]},{employees:roster}).tables.clock,view=book.getSheetByName('打卡紀錄');if(!view)throw Error('UNIFIED_VIEW_MISSING');
  var width=view.getLastColumn(),headers=view.getRange(1,1,1,width).getValues()[0];if(width===11&&JSON.stringify(headers)===JSON.stringify(exported[0].slice(0,11)))view.getRange(1,12).setValue(exported[0][11]);else if(width!==12||JSON.stringify(headers)!==JSON.stringify(exported[0]))throw Error('STAFF_PROJECTION_SCHEMA_INVALID');
  // Only newly persisted originals reach here. Duplicate requests never append views again.
  var at=view.getLastRow()+1;view.getRange(at,1,1,12).setValues([exported[1]]);SpreadsheetApp.flush();if(!staffClockViewRowsEqual_(view.getRange(at,1,1,12).getValues()[0],exported[1]))throw Error('CLOCK_VIEW_READBACK_UNKNOWN');
  if(['enabled','drain'].indexOf(cfg.p.getProperty('STAFF_SHIFT_ENABLED'))>=0){
   var shiftHeaders=['員工ID','日期','類型','當日班別','原申請編號'],shift=book.getSheetByName('V2_每日班別');if(!shift){shift=book.insertSheet('V2_每日班別');shift.getRange(1,1,1,5).setValues([shiftHeaders]);}
   if(shift.getLastColumn()!==5||JSON.stringify(shift.getRange(1,1,1,5).getValues()[0])!==JSON.stringify(shiftHeaders)||!['STANDARD','EARLY'].includes(row.shiftCode))throw Error('STAFF_SHIFT_SCHEMA_INVALID');
   var shiftAt=shift.getLastRow()+1,shiftRow=[row.employeeId,row.date,row.type,row.shiftCode,row.requestId];shift.getRange(shiftAt,1,1,5).setValues([shiftRow]);SpreadsheetApp.flush();var check=shift.getRange(shiftAt,1,1,5).getValues()[0];if(String(check[0])!==row.employeeId||String(check[2])!==row.type||String(check[3])!==row.shiftCode||String(check[4])!==row.requestId||(check[1] instanceof Date?Utilities.formatDate(check[1],'Asia/Taipei','yyyy-MM-dd'):String(check[1]).replaceAll('/','-'))!==row.date)throw Error('CLOCK_SHIFT_READBACK_UNKNOWN');
  }
  cfg._clockProjectionCommitted=id;return {single:true,normal:1};
 },cfg._clockTiming);
}
function staffSelectedRows_(sheet,indices,width){
 var sorted=Array.from(new Set(indices)).sort(function(a,b){return a-b;}),rows=[];
 for(var i=0;i<sorted.length;){var start=sorted[i],end=start;i++;while(i<sorted.length&&sorted[i]===end+1){end=sorted[i];i++;}if(start<2)throw Error('CLOCK_ROW_SCOPE_INVALID');var values=sheet.getRange(start,1,end-start+1,width).getValues();values.forEach(function(v,j){rows.push({rowIndex:start+j,values:v});});}
 return rows;
}
function staffClockScopedNormalRows_(sheet,scope){
 if(!scope||!/^\d{4}-\d{2}-\d{2}$/.test(scope.date)||scope.requestId&&!/^[A-Za-z0-9_-]{12,80}$/.test(scope.requestId))throw Error('CLOCK_READ_SCOPE_INVALID');
 var count=sheet.getLastRow()-1;if(count<=0)return [];
 var pattern='"date"\\s*:\\s*"'+scope.date+'"',found=sheet.getRange(2,2,count,1).createTextFinder(pattern).useRegularExpression(true).matchCase(true).findAll().map(function(range){return range.getRow();});
 if(scope.requestId)sheet.getRange(2,1,count,1).createTextFinder(scope.requestId).matchEntireCell(true).matchCase(true).findAll().forEach(function(range){found.push(range.getRow());});
 return staffSelectedRows_(sheet,found,3).map(function(r){return r.values;});
}
function staffDayMatches_(sheet,date){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('CLOCK_DAY_INVALID');var count=sheet.getLastRow()-1;if(count<=0)return [];
 var p=date.split('-'),pattern='^\\s*'+p[0]+'[/-]0?'+Number(p[1])+'[/-]0?'+Number(p[2])+'(?:[ T]00:00(?::00)?)?\\s*$';
 return sheet.getRange(2,2,count,1).createTextFinder(pattern).useRegularExpression(true).matchCase(true).findAll().map(function(r){return r.getRow();});
}
function staffLegacyClocksDay_(cfg,data,date){
 var book=SpreadsheetApp.openById(cfg.source),tables=[];
 ['打卡紀錄','打卡紀錄_歷史'].forEach(function(name){var sh=book.getSheetByName(name);if(!sh){if(name==='打卡紀錄')throw Error('STAFF_LEGACY_CLOCK_MISSING');return;}
  var width=sh.getLastColumn();if(width!==11&&width!==12)throw Error('LEGACY_CLOCK_SCHEMA_INVALID');var table=[sh.getRange(1,1,1,width).getValues()[0]];
  staffSelectedRows_(sh,staffDayMatches_(sh,date),width).forEach(function(item){var row=item.values;if(String(row[10])!=='LINE')return;if(row[0] instanceof Date)row[0]=row[0].toISOString();if(row[1] instanceof Date)row[1]=Utilities.formatDate(row[1],'Asia/Taipei','yyyy-MM-dd');if(row[2] instanceof Date)row[2]=Utilities.formatDate(row[2],'Asia/Taipei','HH:mm:ss');table.push(row);});tables.push(table);
 });
 return V2StaffLegacyClocks.parse(tables,data.bindings.employees,date.slice(0,7)).filter(function(row){return row.date===date;});
}
var PropertiesService={getScriptProperties:function(){return smokeProps;}};
var sjcl={cipher:{},exception:{invalid:function(message){this.message=message;}}};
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
// Candidate only. Trusted server configuration supplies the physical tag's
// member sites. No browser-provided company, coordinates or distance is used.
var NfcSharedSites = (function () {
  function resolve(employee, tag, sites) {
    if (!employee || employee.active !== true || !employee.employeeId || !employee.company) throw Error('EMPLOYEE_DISABLED');
    if (!tag || tag.enabled !== true || !Array.isArray(tag.siteCodes) || !tag.siteCodes.length ||
        tag.siteCodes.some(code => typeof code !== 'string' || !code) || new Set(tag.siteCodes).size !== tag.siteCodes.length) throw Error('TAG_SITE_CONFIG_INVALID');
    if (!Array.isArray(sites) || sites.some(site => !site || !site.code || typeof site.name !== 'string' || typeof site.company !== 'string') ||
        new Set(sites.map(site => site.code)).size !== sites.length || tag.siteCodes.some(code => !sites.some(site => site.code === code))) throw Error('SITE_CONFIG_INVALID');
    const allowed = employee.allowedCodes;
    if (!Array.isArray(allowed) || allowed.some(code => typeof code !== 'string' || !code) || new Set(allowed).size !== allowed.length) throw Error('EMPLOYEE_SITE_CONFIG_INVALID');
    let candidates = sites.filter(site => tag.siteCodes.includes(site.code) &&
      (allowed.length ? allowed.includes(site.code) : !site.company || site.company === employee.company));
    if (!candidates.length) throw Error('SITE_NOT_PERMITTED');
    // Co-located companies share one card; keep the company on the employee's
    // verified roster entry, rather than trusting a company selected in a URL.
    const sameCompany = candidates.filter(site => site.company === employee.company);
    if (sameCompany.length) candidates = sameCompany;
    if (candidates.length > 1) {
      const preferred = tag.preferredSiteByEmployee && tag.preferredSiteByEmployee[employee.employeeId];
      candidates = candidates.filter(site => site.code === preferred);
    }
    if (candidates.length !== 1) throw Error('SITE_ASSIGNMENT_REQUIRED');
    const site = candidates[0];
    return {siteCode: site.code, siteName: site.name, company: employee.company,
      source: 'NFC', distanceMeters: null, accuracyMeters: null};
  }
  return {resolve};
})();
if (typeof module !== 'undefined') module.exports = NfcSharedSites;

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
      catch (error) {if(!error.code)console.log('CLOUD_SMOKE_SERVICE '+String(error.message));
        const code = error.code || (NfcClockPolicy.errors.includes(error.message) ? error.message : 'RESULT_UNKNOWN');
        return {ok: false, code};
      }
    }};
  }
  return {create, canonical, fold};
})();
if (typeof module !== 'undefined') module.exports = NfcUnifiedService;

'use strict';
// Project only the exact immutable NFC original. Replays repair this original,
// preserving all unrelated rows and the existing natural-key conflict rules.
function staffNfcEnsureProjection_(cfg,book,id) {
  if(!/^V2_NFC_[a-f0-9]{32}$/.test(id||''))throw Error('NFC_REQUEST_INVALID');
  var cached=cfg._clockWrittenNormal,row;
  if(cached&&cached.row.requestId===id&&cached.serialized===JSON.stringify(cached.row))row=cached.row;
  else {
    var normal=staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']),count=normal.getLastRow()-1;
    var found=count>0?normal.getRange(2,1,count,1).createTextFinder(id).matchEntireCell(true).matchCase(true).findAll():[];
    if(found.length!==1)throw Error('NFC_ORIGINAL_REQUIRED');
    var original=normal.getRange(found[0].getRow(),1,1,3).getValues()[0];row=JSON.parse(original[1]);
    if(original[0]!==id)throw Error('NFC_ORIGINAL_INVALID');
  }
  if(!NfcRecordEvidence.valid(row))throw Error('NFC_ORIGINAL_INVALID');
  staffCheckRow_(row,staffTables_(cfg));
  var maintenanceFallback=false;
  var result=staffLock_(function(){
    if(!staffNfcEnabled_(cfg)||!staffCanWrite_(cfg))throw Error('NFC_DISABLED');
    // Check inside the same write lock as administrator corrections. A day
    // with an audit must use the established overlay/void projection, never
    // append an immutable old time over its corrected or voided display.
    if(typeof staffMaintActive_==='function'&&staffMaintActive_(cfg)){
      var key=row.employeeId+'|'+row.date,audit=staffMaintAudit_(cfg,book,key);
      if(audit.latest.has(key)){maintenanceFallback=true;return;}
    }
    var roster=cfg._clockRequestRoster;if(!roster)throw Error('CLOCK_ROSTER_UNCONFIRMED');
    var incoming=V2StaffExport.tables({ledger:[V2StaffJournal.HEADERS],normal:[row]},{employees:roster}).tables.clock;
    var view=book.getSheetByName('打卡紀錄');if(!view)throw Error('UNIFIED_VIEW_MISSING');
    var width=view.getLastColumn(),header=view.getRange(1,1,1,width).getValues()[0],expand=width===11&&JSON.stringify(header)===JSON.stringify(incoming[0].slice(0,11));
    if(!expand&&(width!==12||JSON.stringify(header)!==JSON.stringify(incoming[0])))throw Error('STAFF_PROJECTION_SCHEMA_INVALID');
    var selected=staffSelectedRows_(view,staffDayMatches_(view,row.date),width),existing=[incoming[0]];
    selected.forEach(function(item){existing.push(expand?item.values.concat(''):item.values);});
    var merged=V2StaffUnifiedViews.merge(existing,incoming,'clock',staffProjectionNormalizers_());
    if(merged.length<existing.length||merged.length>existing.length+1)throw Error('NFC_PROJECTION_PLAN_INVALID');
    if(expand)view.getRange(1,12).setValue(incoming[0][11]);
    merged.slice(1).forEach(function(value,i){
      if(i<selected.length&&staffClockViewRowsEqual_(value,existing[i+1]))return;
      var at=i<selected.length?selected[i].rowIndex:view.getLastRow()+1;
      view.getRange(at,1,1,12).setValues([value]);SpreadsheetApp.flush();
      if(!staffClockViewRowsEqual_(view.getRange(at,1,1,12).getValues()[0],value))throw Error('CLOCK_VIEW_READBACK_UNKNOWN');
    });
    return staffNfcEnsureShift_(cfg,book,row);
  },cfg._clockTiming);
  if(!maintenanceFallback)return result;
  // The established helper acquires and rereads under its own exclusive
  // lock. Do not nest locks or cache an audit snapshot between these calls.
  staffProjectBaseViews_(cfg,book,true,false);
  return staffLock_(function(){
    if(!staffNfcEnabled_(cfg)||!staffCanWrite_(cfg))throw Error('NFC_DISABLED');
    return staffNfcEnsureShift_(cfg,book,row);
  },cfg._clockTiming);
}
function staffNfcEnsureShift_(cfg,book,row){
    if(['enabled','drain'].indexOf(cfg.p.getProperty('STAFF_SHIFT_ENABLED'))<0)return;
    var headers=['員工ID','日期','類型','當日班別','原申請編號'],sheet=book.getSheetByName('V2_每日班別');
    if(!sheet){sheet=book.insertSheet('V2_每日班別');sheet.getRange(1,1,1,5).setValues([headers]);}
    if(sheet.getLastColumn()!==5||JSON.stringify(sheet.getRange(1,1,1,5).getValues()[0])!==JSON.stringify(headers)||!['STANDARD','EARLY'].includes(row.shiftCode))throw Error('NFC_SHIFT_SCHEMA_INVALID');
    var existingShift=sheet.getLastRow()>1?sheet.getRange(2,5,sheet.getLastRow()-1,1).createTextFinder(row.requestId).matchEntireCell(true).matchCase(true).findAll():[];
    if(existingShift.length>1)throw Error('NFC_SHIFT_DUPLICATE');
    var expected=[row.employeeId,row.date,row.type,row.shiftCode,row.requestId];
    function same(values){return String(values[0])===expected[0]&&(values[1] instanceof Date?Utilities.formatDate(values[1],'Asia/Taipei','yyyy-MM-dd'):String(values[1]).replaceAll('/','-'))===expected[1]&&values.slice(2).every(function(value,i){return String(value)===String(expected[i+2]);});}
    if(existingShift.length){if(!same(sheet.getRange(existingShift[0].getRow(),1,1,5).getValues()[0]))throw Error('NFC_SHIFT_CONFLICT');return;}
    var index=sheet.getLastRow()+1;sheet.getRange(index,1,1,5).setValues([expected]);SpreadsheetApp.flush();
    if(!same(sheet.getRange(index,1,1,5).getValues()[0]))throw Error('NFC_SHIFT_READBACK_UNKNOWN');
}


'use strict';
function staffNfcOwnerPage_() {
  return HtmlService.createHtmlOutput(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><title>NFC 手機登記</title>
<style>body{margin:0;background:#eef3f4;color:#213432;font:20px system-ui}main{max-width:660px;margin:auto;padding:22px}h1{font-size:28px}section{background:white;border-radius:16px;margin:18px 0;padding:20px}button,select,input{box-sizing:border-box;width:100%;font:inherit;border-radius:10px;padding:14px;margin:8px 0}button{background:#326654;color:white;border:0}button:disabled{opacity:.5}input,select{border:1px solid #bccaca}p{line-height:1.6;white-space:pre-line}</style></head><body><main>
<h1>NFC 手機登記</h1><section><p>請用公司管理者 Google 帳號開啟。確認員工本人後，再提供一次性手機設定碼。</p>
<p id="status" role="status">正在確認管理者……</p><div id="actions" hidden><label for="employee">登記員工</label><select id="employee"></select><button id="issue">產生手機設定碼</button>
<div id="codePanel" hidden><input id="code" type="password" readonly autocomplete="off"><button id="copy">複製手機設定碼</button><p>請在 10 分鐘內貼到 NFC 打卡頁，按「完成登記」。設定碼只能使用一次。</p></div>
<button id="devices">管理已登記手機</button><div id="deviceList"></div></div></section></main><script>
const el=id=>document.getElementById(id);let people=[],nonce=null,forEmployee=null;
const random=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
const show=text=>el('status').textContent=text;
function error(reply){return reply&&reply.code==='OWNER_REQUIRED'?'請在 Safari 登入公司管理者 Google 帳號後，重開此頁。':reply&&reply.code==='FEATURE_DISABLED'?'NFC 正式試用尚未開放。':'服務暫時無法確認，請稍後重試。';}
google.script.run.withSuccessHandler(reply=>{if(!reply||!reply.ok){show(error(reply));return;}people=reply.result.employees;
for(const person of people){const option=document.createElement('option');option.value=person.employeeId;option.textContent=person.name+'（'+person.company+'）';el('employee').append(option);}
el('actions').hidden=false;el('issue').disabled=!reply.result.enabled;show(reply.result.enabled?'請選擇員工，產生手機設定碼。':'NFC 正式試用尚未開放。');
}).withFailureHandler(()=>show('目前無法連線，請重新開啟。')).nfcOwnerRoster();
el('issue').onclick=()=>{const id=el('employee').value;if(!id)return;if(!nonce||forEmployee!==id){nonce=random();forEmployee=id;}
el('issue').disabled=true;el('employee').disabled=true;el('codePanel').hidden=true;el('code').value='';show('正在產生手機設定碼……');
google.script.run.withSuccessHandler(reply=>{el('issue').disabled=false;el('employee').disabled=false;if(!reply||!reply.ok){show(error(reply));return;}nonce=null;el('code').value=reply.result.code;el('codePanel').hidden=false;show('設定碼已產生。請按「複製手機設定碼」。');
}).withFailureHandler(()=>{el('issue').disabled=false;el('employee').disabled=false;show('連線中斷，請按同一按鈕重試。');}).nfcOwnerIssueCode(id,nonce);};
el('copy').onclick=async()=>{const field=el('code');let ok=false;try{await navigator.clipboard.writeText(field.value);ok=true;}catch(_){field.type='text';field.focus();field.select();try{ok=document.execCommand('copy');}catch(_){}field.type='password';}show(ok?'手機設定碼已複製，請回到 NFC 打卡頁貼上。':'無法自動複製，請長按設定碼欄位選擇複製。');};
el('devices').onclick=()=>{el('devices').disabled=true;google.script.run.withSuccessHandler(reply=>{el('devices').disabled=false;if(!reply||!reply.ok){show(error(reply));return;}el('deviceList').replaceChildren();for(const device of reply.result){const item=document.createElement('p'),person=people.find(p=>p.employeeId===device.employeeId);item.textContent=(person?person.name:device.employeeId)+' · '+(device.active?'啟用':'停用')+'\\n'+device.deviceId;const button=document.createElement('button');button.textContent='撤銷這支手機';button.disabled=!device.active;button.onclick=()=>{button.disabled=true;google.script.run.withSuccessHandler(result=>{if(result&&result.ok)show('手機憑證已撤銷。');else{button.disabled=false;show(error(result));}}).withFailureHandler(()=>{button.disabled=false;show('連線中斷，請重新查詢手機狀態。');}).nfcOwnerRevoke(device.deviceId);};item.append(button);el('deviceList').append(item);}}).withFailureHandler(()=>{el('devices').disabled=false;show('目前無法連線。');}).nfcOwnerDevices();};
<\/script></body></html>`).addMetaTag('viewport','width=device-width,initial-scale=1');
}

'use strict';
// Formal integration candidate. Default OFF. No setup can enable the pilot.
function staffNfcOwner_() {
  var active=Session.getActiveUser().getEmail();
  return !!active&&active===Session.getEffectiveUser().getEmail();
}
function staffNfcHash_(value) {
  return NfcCrypto.hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,value,Utilities.Charset.UTF_8)).toLowerCase();
}
function staffNfcSign_(key,value) {
  return NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(value).getBytes(),NfcCrypto.bytes(key,32))).toLowerCase();
}
function staffNfcConfig_(cfg) {
  var p=cfg.p,data=staffTables_(cfg),roster=cfg._clockRequestRoster;
  if(!roster)throw Error('NFC_ROSTER_UNAVAILABLE');
  var pilot=JSON.parse(p.getProperty('STAFF_NFC_PILOT_IDS')||'[]'),tags=JSON.parse(p.getProperty('STAFF_NFC_TAGS')||'{}'),key=p.getProperty('STAFF_NFC_ADMIN_KEY');
  if(!Array.isArray(pilot)||!pilot.length||new Set(pilot).size!==pilot.length||pilot.some(function(id){return typeof id!=='string'||/^TEST/.test(id);})||!/^[a-f0-9]{64}$/.test(key||'')||/^0+$/.test(key))throw Error('NFC_CONFIG_INVALID');
  var shifts=staffShiftIds_(cfg),employees={};
  data.bindings.employees.forEach(function(e){var named=roster.filter(function(r){return r.employeeId===e.employeeId;});if(named.length!==1)throw Error('NFC_ROSTER_INVALID');employees[e.employeeId]=Object.assign({},e,{name:named[0].name,shiftEligible:shifts.indexOf(e.employeeId)>=0});});
  if(pilot.some(function(id){return !employees[id]||!employees[id].active;}))throw Error('NFC_PILOT_INVALID');
  Object.keys(tags).forEach(function(id){var tag=tags[id];if(!/^[A-Za-z0-9_-]{1,50}$/.test(id)||tag.profile!=='PICC_ENCRYPTED_EMPTY_MAC'||!/^[a-f0-9]{14}$/i.test(tag.uid||'')||!/^[a-f0-9]{32}$/i.test(tag.metaKey||'')||!/^[a-f0-9]{32}$/i.test(tag.readKey||'')||/^0+$/.test(tag.metaKey)||/^0+$/.test(tag.readKey)||tag.metaKey===tag.readKey||!Number.isInteger(tag.replayFloor)||tag.replayFloor< -1||tag.replayFloor>0xffffff||!Array.isArray(tag.siteCodes)||!tag.siteCodes.length||tag.siteCodes.some(function(code){return !data.sites.some(function(site){return site.code===code;});}))throw Error('NFC_TAG_CONFIG_INVALID');});
  if(!Object.keys(tags).length)throw Error('NFC_TAG_CONFIG_INVALID');
  return {environment:'STAFF_NFC_CANDIDATE',adminId:'STAFF_NFC_OWNER_V1',adminKey:key,pilotEmployeeIds:pilot,employees:employees,sites:data.sites,tags:tags,shiftDrain:p.getProperty('STAFF_SHIFT_ENABLED')==='drain'};
}
function staffNfcEnabled_(cfg) {
  return cfg.p.getProperty('STAFF_NFC_ENABLED')==='pilot'&&cfg.p.getProperty('STAFF_NFC_READERS_READY')==='yes'&&staffCanWrite_(cfg);
}
function staffNfcJournal_(cfg) {
  var id=cfg.p.getProperty('STAFF_NFC_CREDENTIAL_BOOK');
  if(!id||id===cfg.source||id===cfg.target)throw Error('NFC_CREDENTIAL_BOOK_REQUIRED');
  var book=SpreadsheetApp.openById(id);
  if(book.getName()!=='YC_NFC_PRIVATE_CREDENTIALS_V1')throw Error('NFC_CREDENTIAL_BOOK_INVALID');
  var sheet=staffSheet_(book,'NFC手機憑證流水',['EVENT_ID','EVENT_JSON','SHA256']);
  return {read:function(){
    var values=sheet.getLastRow()>1?sheet.getRange(2,1,sheet.getLastRow()-1,3).getValues():[];
    return values.map(function(row){if(staffNfcHash_(row[1])!==row[2])throw Error('NFC_JOURNAL_INTEGRITY');var event=JSON.parse(row[1]);if(event.id!==row[0])throw Error('NFC_JOURNAL_INTEGRITY');return event;});
  },append:function(event){
    if(!staffNfcEnabled_(cfg))throw Error('NFC_DISABLED');
    if(event.kind==='CLAIM')staffNfcAssertReadDay_(cfg);
    var serialized=JSON.stringify(event);if(serialized.length>30000)throw Error('NFC_EVENT_TOO_LARGE');
    var at=sheet.getLastRow()+1,row=[event.id,serialized,staffNfcHash_(serialized)];
    sheet.getRange(at,1,1,3).setNumberFormat('@').setValues([row]);SpreadsheetApp.flush();
    if(JSON.stringify(sheet.getRange(at,1,1,3).getValues()[0])!==JSON.stringify(row))throw Error('NFC_RESULT_UNKNOWN');
  }};
}
function nfcCall(request) {
  try {
    if(!request||JSON.stringify(request).length>8192)throw Error('NFC_REQUEST_INVALID');
    var cfg=staffSettings_();if(!staffNfcEnabled_(cfg))return {ok:false,code:'FEATURE_DISABLED'};cfg._clockRequestMemo=true;cfg._clockTiming={};
    function execute(){
      if(!staffNfcEnabled_(cfg))return {ok:false,code:'FEATURE_DISABLED'};
    if(['PROFILE','CLAIM','PUNCH','LOOKUP'].indexOf(request.operation)>=0){
      cfg._nfcScopedRead=true;cfg._clockReadScope={date:Utilities.formatDate(new Date(),'Asia/Taipei','yyyy-MM-dd'),requestId:request.operation==='LOOKUP'?request.args&&request.args.requestId:request.requestId};
    }
    var config=staffNfcConfig_(cfg),book=staffBook_(cfg);
    var store=NfcSharedStore.create({normalStore:staffNormal_(cfg,book),journal:staffNfcJournal_(cfg),companyCompatible:staffCompanyCompatible_});
    var service=NfcUnifiedService.create({store:store,config:config,now:function(){staffNfcAssertReadDay_(cfg);return Date.now();},crypto:{equal:NfcCrypto.equal,sha256:staffNfcHash_,hmac:staffNfcSign_}});
    var result=service.handle(request);
    if(result.ok&&result.result&&result.result.source==='NFC'&&['PUNCH','LOOKUP'].indexOf(request.operation)>=0){
      try {staffNfcEnsureProjection_(cfg,book,result.result.requestId);result.result.exportProjection='CURRENT';}
      catch(_){result.result.exportProjection='PENDING';}
    }
    return result;
    }
    if(request.operation==='IDENTITY')return execute();
    // Create the adapters and read their Sheets headers only after acquiring
    // the shared lock. Sheets can otherwise cache a pre-lock empty range,
    // even when a later TextFinder already sees another request's new row.
    // Keep original save, correction overlay and view readback in one lease.
    return staffLock_(function(){
      cfg._clockTiming._nfcExclusiveLease=true;
      try{return execute();}finally{delete cfg._clockTiming._nfcExclusiveLease;}
    },cfg._clockTiming);
  } catch(error){console.log('CLOUD_SMOKE_ADAPTER '+String(error.message));return {ok:false,code:'SERVICE_UNAVAILABLE'};}
}
function nfcOwnerRoster() {
  if(!staffNfcOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  try {var cfg=staffSettings_();cfg._clockRequestMemo=true;var config=staffNfcConfig_(cfg);
    return {ok:true,result:{enabled:staffNfcEnabled_(cfg),employees:config.pilotEmployeeIds.map(function(id){var e=config.employees[id];return {employeeId:id,name:e.name,company:e.company};})}};
  }catch(error){console.log('CLOUD_SMOKE_ADAPTER '+String(error.message));return {ok:false,code:'SERVICE_UNAVAILABLE'};}
}
function nfcOwnerIssueCode(employeeId,requestId) {
  if(!staffNfcOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  if(!/^[a-f0-9]{32}$/.test(requestId||''))return {ok:false,code:'INVALID_INPUT'};
  try {var cfg=staffSettings_();if(!staffNfcEnabled_(cfg))return {ok:false,code:'FEATURE_DISABLED'};
    cfg._clockRequestMemo=true;var config=staffNfcConfig_(cfg);
    if(config.pilotEmployeeIds.indexOf(employeeId)<0)return {ok:false,code:'EMPLOYEE_DISABLED'};
    var code=staffNfcSign_(config.adminKey,'staff-phone-code-v1|'+employeeId+'|'+requestId);
    var request={v:1,deviceId:config.adminId,requestId:'V2_NFC_OWNER_'+requestId,operation:'ISSUE',args:{employeeId:employeeId,codeHash:staffNfcHash_(code)},issuedAt:Date.now()};
    request.signature=staffNfcSign_(config.adminKey,NfcUnifiedService.canonical(request));
    var result=nfcCall(request);return result.ok?{ok:true,result:{code:code,employeeId:employeeId}}:result;
  }catch(error){console.log('CLOUD_SMOKE_ADAPTER '+String(error.message));return {ok:false,code:'SERVICE_UNAVAILABLE'};}
}
function nfcOwnerDevices() {
  if(!staffNfcOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  return staffNfcOwnerOperation_('DEVICES',{});
}
function nfcOwnerRevoke(deviceId) {
  if(!staffNfcOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  if(!/^[A-Za-z0-9_-]{16,80}$/.test(deviceId||''))return {ok:false,code:'INVALID_INPUT'};
  return staffNfcOwnerOperation_('REVOKE',{deviceId:deviceId});
}
function staffNfcOwnerOperation_(operation,args) {
  try {var cfg=staffSettings_();cfg._clockRequestMemo=true;var config=staffNfcConfig_(cfg);
    var request={v:1,deviceId:config.adminId,requestId:'V2_NFC_OWNER_'+Utilities.getUuid().replace(/-/g,''),operation:operation,args:args,issuedAt:Date.now()};
    request.signature=staffNfcSign_(config.adminKey,NfcUnifiedService.canonical(request));return nfcCall(request);
  }catch(error){console.log('CLOUD_SMOKE_ADAPTER '+String(error.message));return {ok:false,code:'SERVICE_UNAVAILABLE'};}
}
function staffNfcPrepareOwner() {
  if(!staffNfcOwner_())throw Error('OWNER_REQUIRED');
  var cfg=staffSettings_();cfg._clockRequestMemo=true;staffBook_(cfg);staffNfcConfig_(cfg);
  if(cfg.p.getProperty('STAFF_NFC_ENABLED')==='pilot')throw Error('NFC_ALREADY_ENABLED');
  var id=cfg.p.getProperty('STAFF_NFC_CREDENTIAL_BOOK');
  if(id){staffNfcJournal_(cfg);console.log('NFC credential store already prepared; activation unchanged.');return;}
  var book=SpreadsheetApp.create('YC_NFC_PRIVATE_CREDENTIALS_V1'),sheet=book.getSheets()[0];sheet.setName('NFC手機憑證流水');
  sheet.getRange(1,1,1,3).setValues([['EVENT_ID','EVENT_JSON','SHA256']]);sheet.setFrozenRows(1);SpreadsheetApp.flush();
  cfg.p.setProperty('STAFF_NFC_CREDENTIAL_BOOK',book.getId());
  console.log('NFC credential store prepared; activation remains OFF.');
}
function staffNfcBridge_(event) {
  var channel=String(event.parameter.channel||'');if(!/^[a-f0-9]{48}$/.test(channel))return HtmlService.createHtmlOutput('請從 NFC 備援打卡頁進入。');
  var origin='https://line-punch.github.io';
  var html='<!doctype html><meta charset="utf-8"><script>const origin='+JSON.stringify(origin)+',channel='+JSON.stringify(channel)+';'+
    'window.addEventListener("message",event=>{if(event.origin!==origin||event.source!==window.top||!event.data||event.data.channel!==channel||event.data.kind!=="NFC_CALL")return;'+
    'const id=event.data.id;if(typeof id!=="string"||!/^[a-f0-9]{32}$/.test(id))return;'+
    'google.script.run.withSuccessHandler(result=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result},origin)).withFailureHandler(()=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result:{ok:false,code:"SERVICE_UNAVAILABLE"}},origin)).nfcCall(event.data.request);'+
    '});window.top.postMessage({kind:"NFC_READY",channel},origin);<\/script>';
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// Request-local day scope only. Credentials and all consumed NFC originals are
// still freshly read under the same exclusive GPS/NFC write lock.
function staffNfcAssertReadDay_(cfg){
 if(cfg._nfcScopedRead&&Utilities.formatDate(new Date(),'Asia/Taipei','yyyy-MM-dd')!==cfg._clockReadScope.date){var error=Error('CLOCK_DAY_CHANGED');error.code='CLOCK_DAY_CHANGED';throw error;}
}
function staffNfcOriginalRows_(cfg,sheet){
 var count=sheet.getLastRow()-1;if(count<=0)return [];
 var indices=sheet.getRange(2,1,count,1).createTextFinder('^V2_NFC_').useRegularExpression(true).matchCase(true).findAll().map(function(range){return range.getRow();});
 var data=staffTables_(cfg);
 return staffSelectedRows_(sheet,indices,3).map(function(item){var values=item.values,row=JSON.parse(values[1]);staffCheckRow_(row,data);if(values[0]!==row.requestId||!NfcRecordEvidence.valid(row))throw Error('STAFF_NORMAL_INVALID');return row;});
}

// Embedded inside the owner-only function, with only synthetic employees and
// new private workbooks. None of these properties reach the deployed service.
var smokeValues={},smokeBook,smokeCfg,loseNextNfcWrite=false;
var smokeProps={getProperty:function(key){return Object.prototype.hasOwnProperty.call(smokeValues,key)?smokeValues[key]:null;},setProperty:function(key,value){smokeValues[key]=value;}};
function staffSettings_(){if(!smokeCfg)throw Error('SMOKE_NOT_READY');return {p:smokeProps,source:smokeCfg.source,target:smokeCfg.target,unified:true,enabled:true,write:true};}
function staffShiftIds_(){return [];}
function staffMaintClockRows_(cfg,book,rows){return rows;}
function staffMaintSequence_(cfg,book,rows){return rows;}
function staffLeaveVoidMerge_(cfg,book,existing,incoming,kind,normalizers){return V2StaffUnifiedViews.merge(existing,incoming,kind,normalizers);}
function runNfcFormalCloudSmoke_(){
  var checks=[];
  function check(label,condition){if(!condition)throw Error('SMOKE_FAILED:'+label);checks.push(label);}
  smokeBook=SpreadsheetApp.create('LINE打卡系統');
  var id=smokeBook.getId();
  if(id==='1353BWbxaznbJIXFTJNQs33EjXE0p9A6ZQLRjZQU2DtE')throw Error('PRODUCTION_BOOK_FORBIDDEN');
  outerSmokeProperties.setProperty('NFC_FORMAL_SMOKE_CLOCK_BOOK',id);
  var A='NFC_FIXTURE_A',B='NFC_FIXTURE_B',subA='U'+'1'.repeat(32),subB='U'+'2'.repeat(32);
  function add(name,rows){var sheet=smokeBook.getSheetByName(name)||smokeBook.insertSheet(name);sheet.getRange(1,1,rows.length,rows[0].length).setValues(rows);return sheet;}
  smokeBook.getSheets()[0].setName('員工資料');
  add('員工資料',[V2StaffTables.HEADERS.employees,[A,'隔離甲','',''+subA,'A','隔離','在職','A1'],[B,'隔離乙','',''+subB,'B','隔離','在職','B1']]);
  add('上班地點',[V2StaffTables.HEADERS.sites,['A1','共用現場 A','A','1,1',50],['B1','共用現場 B','B','1,1',50]]);
  add('審核通知名單',[V2StaffTables.HEADERS.assignments]);
  add('V2_正常打卡',[['REQUEST_ID','ROW_JSON','UTC_TIME']]);add('V2_申請流水',[V2StaffJournal.HEADERS]);
  add('打卡紀錄',[['時間戳記','日期','時間','員工ID','姓名','類型','地點代碼','地點名稱','GPS','備註','來源','出勤段次']]);
  SpreadsheetApp.flush();
  smokeCfg={source:id,target:id};
  smokeValues={STAFF_ENABLED:'enabled',STAFF_WRITE_ENABLED:'enabled',STAFF_LEGACY_CUTOVER_CONFIRMED:'yes',STAFF_START_UTC:'2020-01-01T00:00:00Z',STAFF_NFC_ENABLED:'pilot',STAFF_NFC_READERS_READY:'yes',STAFF_NFC_PILOT_IDS:JSON.stringify([A,B]),STAFF_NFC_ADMIN_KEY:'a3'.repeat(32),STAFF_NFC_TAGS:JSON.stringify({SMOKE_SHARED:{enabled:true,profile:'PICC_ENCRYPTED_EMPTY_MAC',uid:'04DE5F1EACC040',metaKey:'23'.repeat(16),readKey:'51'.repeat(16),replayFloor:-1,siteCodes:['A1','B1']}})};
  // Preparation is a separate owner action. It never activates the pilot.
  smokeValues.STAFF_NFC_ENABLED='off';staffNfcPrepareOwner();
  outerSmokeProperties.setProperty('NFC_FORMAL_SMOKE_CREDENTIAL_BOOK',smokeValues.STAFF_NFC_CREDENTIAL_BOOK);
  check('prepare-keeps-feature-off',smokeValues.STAFF_NFC_ENABLED==='off');smokeValues.STAFF_NFC_ENABLED='pilot';
  var nativeNormal=staffNormal_;
  staffNormal_=function(cfg,book){var base=nativeNormal(cfg,book);return {read:base.read,transaction:function(fn){return base.transaction(function(tx){var wrapped=Object.assign({},tx,{create:function(row){tx.create(row);if(loseNextNfcWrite&&row.source==='NFC'){loseNextNfcWrite=false;throw Error('SIMULATED_REPLY_LOSS_AFTER_DURABLE_WRITE');}}});return fn(wrapped);});}};};
  var phones={},serial=0;
  function request(employeeId,operation,args,requestId){var phone=phones[employeeId],r={v:1,deviceId:phone.id,requestId:requestId||'V2_NFC_'+String(++serial).padStart(32,'0'),operation:operation,args:args||{},issuedAt:Date.now()};r.signature=staffNfcSign_(phone.key,NfcUnifiedService.canonical(r));return nfcCall(r);}
  function requireOk(label,reply){if(!reply||!reply.ok)throw Error('SMOKE_FAILED:'+label+':'+(reply&&reply.code||'NO_REPLY'));check(label,true);return reply.result;}
  function enroll(employeeId,number){var nonce=String(number).repeat(32),code=requireOk('owner-code-'+number,nfcOwnerIssueCode(employeeId,nonce)).code;phones[employeeId]={id:'SMOKE_DEVICE_'+String(number).repeat(24),key:String(number+2).repeat(64)};requireOk('native-enroll-'+number,request(employeeId,'ENROLL',{code:code,keyHex:phones[employeeId].key}));}
  function proof(counter){var config=staffNfcConfig_((function(){var cfg=staffSettings_();cfg._clockRequestMemo=true;return cfg;})()),tag=config.tags.SMOKE_SHARED;
    var bytes=[counter&255,(counter>>>8)&255,(counter>>>16)&255],plain=[199].concat(NfcCrypto.bytes(tag.uid,7),bytes,[0,0,0,0,0]);
    var e=NfcCrypto.hex(NfcCrypto.block(NfcCrypto.bytes(tag.metaKey,16),plain));
    var session=NfcCrypto.cmac(NfcCrypto.bytes(tag.readKey,16),NfcCrypto.bytes('3CC300010080',6).concat(NfcCrypto.bytes(tag.uid,7),bytes));
    var c=NfcCrypto.hex(NfcCrypto.cmac(session,[]).filter(function(_,i){return i%2===1;}));return {tagId:'SMOKE_SHARED',e:e,c:c};}
  function claim(employeeId,counter){return requireOk('native-claim-'+counter,request(employeeId,'CLAIM',proof(counter))).grantId;}
  function punch(employeeId,type,grantId,requestId){return request(employeeId,'PUNCH',{grantId:grantId,type:type,expectedDate:new Date(Date.now()+8*3600000).toISOString().slice(0,10)},requestId);}
  function gps(employeeId,type,requestId){var cfg=staffSettings_();cfg._clockRequestMemo=true;cfg._clockTiming={};var book=staffBook_(cfg),result=V2StaffClock.create({normalStore:staffNormal_(cfg,book),verifyLine:function(){return {source:'VERIFIED_LINE_ID_TOKEN',sub:employeeId===A?subA:subB};},loadTables:function(){return staffTables_(cfg);},clock:{now:function(){var date=new Date(),local=new Date(Date.now()+8*3600000).toISOString();return {epochMs:Date.now(),date:local.slice(0,10),time:local.slice(11,19),utc:date.toISOString()};}},flags:{GPS_CLOCK:true},shiftEligibleIds:[]}).handle({operation:'GPS_CLOCK',args:{requestId:requestId,type:type,capturedAt:Date.now(),lat:1,lng:1,accuracy:1}});requireOk('native-gps-'+type,result);staffProjectSavedClock_(cfg,book,result.request.requestId);return result;}
  enroll(A,1);enroll(B,2);
  gps(A,'上班','V2_GPS_'+'a'.repeat(32));advanceSmokeTime(60000);
  var savedA=requireOk('gps-in-nfc-out',punch(A,'下班',claim(A,1)));
  check('native-original-view-current',savedA.exportProjection==='CURRENT');advanceSmokeTime(60000);
  var savedB=requireOk('nfc-in-other-company',punch(B,'上班',claim(B,2)));
  check('shared-card-own-company',savedB.company==='B'&&savedB.siteCode==='B1');advanceSmokeTime(60000);
  gps(B,'下班','V2_GPS_'+'b'.repeat(32));
  var view=smokeBook.getSheetByName('打卡紀錄').getDataRange().getValues();
  check('four-original-view-rows',view.length===5);
  check('both-sources-in-original-layout',view.slice(1).filter(function(r){return r[10]==='GPS';}).length===2&&view.slice(1).filter(function(r){return r[10]==='NFC';}).length===2);
  check('nfc-has-no-fake-distance',view.slice(1).filter(function(r){return r[10]==='NFC';}).every(function(r){return r[8]===''&&r[9]==='';}));
  advanceSmokeTime(86400000);var grant=claim(A,3),lostId='V2_NFC_'+'c'.repeat(32);loseNextNfcWrite=true;
  check('native-durable-lost-reply',punch(A,'上班',grant,lostId).code==='RESULT_UNKNOWN');
  var found=requireOk('native-original-lookup',request(A,'LOOKUP',{requestId:lostId}));check('native-view-repair',found.exportProjection==='CURRENT');
  check('native-same-id-retry',punch(A,'上班',grant,lostId).duplicate===true);
  check('native-used-grant-rejected',punch(A,'上班',grant).code==='SCAN_REQUIRED');
  check('native-tag-replay-rejected',request(A,'CLAIM',proof(3)).code==='TAG_REPLAY');
  requireOk('native-revoke',nfcOwnerRevoke(phones[A].id));check('native-revoked-phone-denied',request(A,'PROFILE',{}).code==='AUTH_REQUIRED');
  var normal=smokeBook.getSheetByName('V2_正常打卡').getDataRange().getValues(),finalView=smokeBook.getSheetByName('打卡紀錄').getDataRange().getValues();
  check('native-no-duplicate-normal-or-view',normal.length===6&&finalView.length===6);
  return {environment:'SYNTHETIC_NATIVE_SHEETS_COPY',checks:checks,normalRows:normal.length-1,viewRows:finalView.length-1,productionWrites:0,realEmployeesUsed:false,gpsAuthenticationMockedForOwnerTest:true,physicalTagPreviouslyTestedSeparately:true};
}

return runNfcFormalCloudSmoke_();})(SmokeDate);
outerSmokeProperties.setProperty("NFC_FORMAL_SMOKE_RESULT",JSON.stringify(result));console.log(JSON.stringify(result));
}
