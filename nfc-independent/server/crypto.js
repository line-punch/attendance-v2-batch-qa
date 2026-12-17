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
