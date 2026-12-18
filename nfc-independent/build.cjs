'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = __dirname;
const prelude = 'var sjcl = {cipher: {}, exception: {invalid: function(message) {this.message = message;}}};\n';
const inputs = ['protocol.js', 'server/vendor/aes.js', 'server/crypto.js', 'server/clock-policy.js', 'server/service.js', 'server/card-setup.js', 'server/gas-adapter.js', 'server/rehearsal.js'];
fs.writeFileSync(path.join(root, 'NfcIndependentTest.gs'), prelude + inputs.map(file => fs.readFileSync(path.join(root, file), 'utf8')).join('\n'));
console.log('Built NfcIndependentTest.gs');
