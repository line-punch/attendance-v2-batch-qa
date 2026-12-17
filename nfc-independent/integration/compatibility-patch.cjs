'use strict';
// Candidate reader/storage compatibility only; no authentication, GPS radius,
// leave, missing application, HR, endpoint mode or activation flag changes.
function replace(source,before,after,count=1) {
 const found=source.split(before).length-1;
 if(found!==count)throw Error('BASELINE_CONTRACT_CHANGED:'+before.slice(0,70)+':'+found);
 return source.split(before).join(after);
}
function patchClock(source) {
 return replace(source,"!['GPS','LINE','ADMIN'].includes(r.source)","!['GPS','LINE','ADMIN','NFC'].includes(r.source)||(r.source==='NFC'&&!NfcRecordEvidence.valid(r))");
}
function patchViews(source) {
 source=replace(source,"return time(a[2])===time(b[2])&&String(a[10])==='GPS';","return time(a[2])===time(b[2])&&['GPS','NFC'].includes(String(a[10]))&&String(a[10])===String(b[10]);");
 return replace(source,"kind==='clock'&&row[10]!=='GPS'","kind==='clock'&&!['GPS','NFC'].includes(row[10])");
}
function patchExport(source) {
 source=replace(source,"row.source==='GPS'||row.source==='LINE'&&row.legacy===true","row.source==='GPS'||NfcRecordEvidence.valid(row)||row.source==='LINE'&&row.legacy===true");
 return replace(source,"!(row.source==='LINE'&&row.legacy===true&&row.distanceMeters===null)&&","!(row.source==='LINE'&&row.legacy===true&&row.distanceMeters===null||NfcRecordEvidence.valid(row))&&");
}
function patchNormal(source,guardCount=2) {
 source=replace(source,"x.source!=='GPS'","!(x.source==='GPS'||NfcRecordEvidence.valid(x))",guardCount);
 return replace(source,'return fn({list:function(employee)','return fn({originals:read,list:function(employee)');
}
function patchCompatibility(source) {
 source=patchNormal(patchExport(patchClock(patchViews(source))),4);
 source=replace(source,"normal:baseline.filter(function(r){return r.source==='GPS';})","normal:baseline.filter(function(r){return ['GPS','NFC'].includes(r.source);})");
 return replace(source,"baseline.filter(function(r){return r.source==='GPS'&&r.date===today;})","baseline.filter(function(r){return ['GPS','NFC'].includes(r.source)&&r.date===today;})");
}
module.exports={patchCompatibility,patchClock,patchViews,patchExport,patchNormal};
