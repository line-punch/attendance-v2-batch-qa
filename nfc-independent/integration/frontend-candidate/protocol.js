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
