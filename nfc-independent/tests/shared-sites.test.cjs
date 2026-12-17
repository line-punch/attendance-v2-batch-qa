'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const resolver = require('../integration/shared-sites.js');
const sites = [{code:'A1',name:'新莊 A',company:'A'},{code:'B1',name:'新莊 B',company:'B'},{code:'A2',name:'楊梅 A',company:'A'}];
const tag = {enabled:true,siteCodes:['A1','B1']};
const employee = {employeeId:'CANDIDATE_A',active:true,company:'A',allowedCodes:['A1','A2']};
test('shared physical card resolves each employee to their own company at the co-located site', () => {
  const a = resolver.resolve(employee,tag,sites);
  const b = resolver.resolve({...employee,company:'B',allowedCodes:['B1']},tag,sites);
  assert.equal(a.siteCode,'A1'); assert.equal(a.company,'A');
  assert.equal(b.siteCode,'B1'); assert.equal(b.company,'B');
  assert.equal(a.distanceMeters,null); assert.equal(a.accuracyMeters,null); assert.equal(a.source,'NFC');
});
test('NFC resolution never accesses GPS coordinates or LINE identity', () => {
  const noGps = sites.map(site => Object.defineProperties({...site},Object.fromEntries(['lat','lng','radius'].map(key=>[key,{get(){throw Error('GPS_MUST_NOT_BE_USED');}}]))));
  const noLine = Object.defineProperty({...employee},'lineSub',{get(){throw Error('LINE_MUST_NOT_BE_USED');}});
  assert.equal(resolver.resolve(noLine,tag,noGps).siteCode,'A1');
});
test('a Yangmei-only employee cannot use the Xinzhuang card and inactive staff are refused', () => {
  assert.throws(()=>resolver.resolve({...employee,allowedCodes:['A2']},tag,sites),/SITE_NOT_PERMITTED/);
  assert.throws(()=>resolver.resolve({...employee,active:false},tag,sites),/EMPLOYEE_DISABLED/);
});
test('empty explicit permissions preserve the existing company-based site rule', () => {
  assert.equal(resolver.resolve({...employee,allowedCodes:[]},tag,sites).siteCode,'A1');
  assert.equal(resolver.resolve({...employee,company:'B',allowedCodes:[]},tag,sites).siteCode,'B1');
  assert.throws(()=>resolver.resolve({...employee,company:'C',allowedCodes:[]},tag,sites),/SITE_NOT_PERMITTED/);
});
test('ambiguous same-company sites need a trusted server assignment', () => {
  const sharedSites = [...sites,{code:'A3',name:'新莊 A 備用',company:'A'}];
  const sharedTag = {enabled:true,siteCodes:['A1','A3']};
  const permitted = {...employee,allowedCodes:['A1','A3']};
  assert.throws(()=>resolver.resolve(permitted,sharedTag,sharedSites),/SITE_ASSIGNMENT_REQUIRED/);
  assert.equal(resolver.resolve(permitted,{...sharedTag,preferredSiteByEmployee:{CANDIDATE_A:'A3'}},sharedSites).siteCode,'A3');
  assert.throws(()=>resolver.resolve(permitted,{...sharedTag,preferredSiteByEmployee:{CANDIDATE_A:'B1'}},sharedSites),/SITE_ASSIGNMENT_REQUIRED/);
});
test('unknown, repeated or disabled card-site configuration fails closed', () => {
  for (const bad of [{...tag,enabled:false},{...tag,siteCodes:[]},{...tag,siteCodes:['A1','A1']},{...tag,siteCodes:['UNKNOWN']}]) {
    assert.throws(()=>resolver.resolve(employee,bad,sites));
  }
  assert.throws(()=>resolver.resolve({...employee,allowedCodes:['A1','A1']},tag,sites),/EMPLOYEE_SITE_CONFIG_INVALID/);
});
