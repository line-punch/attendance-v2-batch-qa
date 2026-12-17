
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
      transaction(callback) {
        if (active) throw Error('NESTED_TRANSACTION');
        return normalStore.transaction(tx => {
          active = tx;
          try {
            const records = tx.originals().filter(row => row.source === 'NFC').map(NfcRecordEvidence.event);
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
          if (!employee || employee.active !== true || !config.pilotEmployeeIds.includes(device.employeeId)) fail('EMPLOYEE_DISABLED');
          if (device.company !== employee.company) fail('AUTH_REQUIRED');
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
          case 'PROFILE': {
            fields(args, []);
            const rows = store.clocksFor({...employee,employeeId:device.employeeId});
            const current = NfcClockPolicy.policy(rows, clock.date, store.hasClockInRequest({...employee,employeeId:device.employeeId},clock.date));
            return {ok: true, result: {employeeId: device.employeeId, name: employee.name, company: employee.company, date: clock.date, allowed: current.allowed, shiftEligible: !!employee.shiftEligible, todayShift: current.ins[0]?.shiftCode || null}};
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
            let site;try {site=NfcSharedSites.resolve({...employee,employeeId:device.employeeId},tag,config.sites);}catch(error){fail(error.message);}
            let verified;
            try { verified = NfcCrypto.verify(tag, args); } catch (_) { fail('TAG_INVALID'); }
            // Carry the last consumed prototype counter across the cutover;
            // moving to a new credential journal must not revive old links.
            const floor = Number.isInteger(tag.replayFloor) ? tag.replayFloor : -1;
            if (verified.counter <= Math.max(state.counters[args.tagId] ?? -1, floor)) fail('TAG_REPLAY');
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

'use strict';
// Repairable projection into the original 打卡紀錄 layout. The normal ledger
// is authoritative; retries rebuild through the existing idempotent merger.
// Leave, missing applications and salary queries are never projected here.
function staffNfcEnsureProjection_(cfg,book,id) {
  if(!/^V2_NFC_[a-f0-9]{32}$/.test(id||''))throw Error('NFC_REQUEST_INVALID');
  var normal=staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']),count=normal.getLastRow()-1;
  var found=count>0?normal.getRange(2,1,count,1).createTextFinder(id).matchEntireCell(true).matchCase(true).findAll():[];
  if(found.length!==1)throw Error('NFC_ORIGINAL_REQUIRED');
  var original=normal.getRange(found[0].getRow(),1,1,3).getValues()[0],row=JSON.parse(original[1]);
  if(original[0]!==id||!NfcRecordEvidence.valid(row))throw Error('NFC_ORIGINAL_INVALID');
  staffCheckRow_(row,staffTables_(cfg));
  // Same helper as the existing formal clock projection, with onlyClock=true.
  staffProjectBaseViews_(cfg,book,true,false);
  if(['enabled','drain'].indexOf(cfg.p.getProperty('STAFF_SHIFT_ENABLED'))<0)return;
  staffLock_(function(){
    if(!staffNfcEnabled_(cfg))throw Error('NFC_DISABLED');
    var headers=['員工ID','日期','類型','當日班別','原申請編號'],sheet=book.getSheetByName('V2_每日班別');
    if(!sheet){sheet=book.insertSheet('V2_每日班別');sheet.getRange(1,1,1,5).setValues([headers]);}
    if(sheet.getLastColumn()!==5||JSON.stringify(sheet.getRange(1,1,1,5).getValues()[0])!==JSON.stringify(headers))throw Error('NFC_SHIFT_SCHEMA_INVALID');
    var existing=sheet.getLastRow()>1?sheet.getRange(2,5,sheet.getLastRow()-1,1).createTextFinder(id).matchEntireCell(true).matchCase(true).findAll():[];
    if(existing.length>1)throw Error('NFC_SHIFT_DUPLICATE');
    var expected=[row.employeeId,row.date,row.type,row.shiftCode,row.requestId];
    function same(values){return String(values[0])===expected[0]&&(values[1] instanceof Date?Utilities.formatDate(values[1],'Asia/Taipei','yyyy-MM-dd'):String(values[1]).replaceAll('/','-'))===expected[1]&&values.slice(2).every(function(value,i){return String(value)===String(expected[i+2]);});}
    if(existing.length){if(!same(sheet.getRange(existing[0].getRow(),1,1,5).getValues()[0]))throw Error('NFC_SHIFT_CONFLICT');return;}
    var at=sheet.getLastRow()+1;sheet.getRange(at,1,1,5).setValues([expected]);SpreadsheetApp.flush();
    if(!same(sheet.getRange(at,1,1,5).getValues()[0]))throw Error('NFC_SHIFT_READBACK_UNKNOWN');
  });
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
    var serialized=JSON.stringify(event);if(serialized.length>30000)throw Error('NFC_EVENT_TOO_LARGE');
    var at=sheet.getLastRow()+1,row=[event.id,serialized,staffNfcHash_(serialized)];
    sheet.getRange(at,1,1,3).setNumberFormat('@').setValues([row]);SpreadsheetApp.flush();
    if(JSON.stringify(sheet.getRange(at,1,1,3).getValues()[0])!==JSON.stringify(row))throw Error('NFC_RESULT_UNKNOWN');
  }};
}
function nfcCall(request) {
  try {
    if(!request||JSON.stringify(request).length>8192)throw Error('NFC_REQUEST_INVALID');
    var cfg=staffSettings_();if(!staffNfcEnabled_(cfg))return {ok:false,code:'FEATURE_DISABLED'};
    cfg._clockRequestMemo=true;cfg._clockTiming={};
    var config=staffNfcConfig_(cfg),book=staffBook_(cfg);
    var store=NfcSharedStore.create({normalStore:staffNormal_(cfg,book),journal:staffNfcJournal_(cfg),companyCompatible:staffCompanyCompatible_});
    var service=NfcUnifiedService.create({store:store,config:config,now:Date.now,crypto:{equal:NfcCrypto.equal,sha256:staffNfcHash_,hmac:staffNfcSign_}});
    var result=service.handle(request);
    if(result.ok&&result.result&&result.result.source==='NFC'&&['PUNCH','LOOKUP'].indexOf(request.operation)>=0){
      try {staffNfcEnsureProjection_(cfg,book,result.result.requestId);result.result.exportProjection='CURRENT';}
      catch(_){result.result.exportProjection='PENDING';}
    }
    return result;
  } catch(_){return {ok:false,code:'SERVICE_UNAVAILABLE'};}
}
function nfcOwnerRoster() {
  if(!staffNfcOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  try {var cfg=staffSettings_();cfg._clockRequestMemo=true;var config=staffNfcConfig_(cfg);
    return {ok:true,result:{enabled:staffNfcEnabled_(cfg),employees:config.pilotEmployeeIds.map(function(id){var e=config.employees[id];return {employeeId:id,name:e.name,company:e.company};})}};
  }catch(_){return {ok:false,code:'SERVICE_UNAVAILABLE'};}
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
  }catch(_){return {ok:false,code:'SERVICE_UNAVAILABLE'};}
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
  }catch(_){return {ok:false,code:'SERVICE_UNAVAILABLE'};}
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
