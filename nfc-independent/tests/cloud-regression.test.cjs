'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {runNative}=require('./helpers/native-harness.cjs'),{regression,cloud}=require('../integration/build-regression-cloud.cjs');
test('the owner cloud regression combines corrected, voided, manual and 11-column cases in one native-sheet context',()=>{
 const {receipt}=runNative(regression());assert.equal(receipt.checks.length,40);assert.equal(receipt.normalRows,6);assert.equal(receipt.viewRows,5);
 const source=cloud();assert.match(source,/NON_TEST_BOOK_FORBIDDEN/);assert.match(source,/REGRESSION_ALREADY_STARTED/);assert.match(source,/NFC_SPEED_CANDIDATE2_20261218_RESULT/);assert.doesNotMatch(source,/NFC_FORMAL_SMOKE_RESULT/);
});
