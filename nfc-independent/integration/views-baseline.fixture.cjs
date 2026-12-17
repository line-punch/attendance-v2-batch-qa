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
  if(kind==='clock')return time(a[2])===time(b[2])&&String(a[10])==='GPS';
  const indices=kind==='leaves'?[1,3,4,5,6,7]:[1,3,5,6,7];
  return indices.every(i=>{
   if((kind==='leaves'&&(i===4||i===5))||(kind==='missing'&&i===3))return day(a[i])===day(b[i]);
   if(kind==='missing'&&i===6)return time(a[i])===time(b[i]);
   return String(a[i]??'')===String(b[i]??'');
  });
 }
 for(const row of incoming.slice(1)){
  if(row.length!==width||kind==='clock'&&row[10]!=='GPS'||kind!=='clock'&&!/^V2_[A-Za-z0-9_-]{8,76}$/.test(String(row[0])))throw Error('UNIFIED_NEW_ROW_INVALID');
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
