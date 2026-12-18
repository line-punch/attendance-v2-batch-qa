var V2Maintenance=(function(){
 'use strict';
 var TYPES=['上班','中途離開','返回','下班'];
 function clone(x){return JSON.parse(JSON.stringify(x));}
 function day(s){if(!/^\d{4}-\d{2}-\d{2}$/.test(s||''))return false;return new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;}
 function effective(originals,entry){
  var edits=new Map((entry&&entry.edits||[]).map(function(e){return [e.requestId,e];}));
  return originals.map(function(r){var x=clone(r),e=edits.get(r.requestId);if(e){if(e.void)return null;x.type=e.type;x.time=e.time;x.maintenance=true;x.maintenanceReason=entry.reason;}
   return x;}).filter(Boolean).sort(function(a,b){return a.time.localeCompare(b.time)||a.requestId.localeCompare(b.requestId);});
 }
 function prepare(base,form,today){
  if(!form||Object.keys(form).some(function(k){return !['employeeId','date','revision','requestId','reason','edits','manuals','preview'].includes(k);}))throw Error('MAINT_FORM');
  if(!day(form.date)||form.date>today||base.employee.employeeId!==form.employeeId||base.date!==form.date)throw Error('MAINT_DAY');
  if(!/^V2_MTX_[a-f0-9]{32}$/.test(form.requestId||'')||typeof form.reason!=='string'||form.reason.trim().length<3||form.reason.length>500||/^[\s]*[=+@-]/.test(form.reason))throw Error('MAINT_REASON');
  if(form.revision!==base.revision)throw Error('MAINT_STALE');
  if(!Array.isArray(form.edits)||!Array.isArray(form.manuals)||form.edits.length>40||form.manuals.length>20)throw Error('MAINT_FORM');
  var known=new Map(base.originals.map(function(r){return [r.requestId,r];})),seen=new Set();
  var edits=form.edits.map(function(e){
   if(!e||Object.keys(e).some(function(k){return !['requestId','type','time','void'].includes(k);})||!known.has(e.requestId)||seen.has(e.requestId)||typeof e.void!=='boolean'||!TYPES.includes(e.type)||!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(e.time||''))throw Error('MAINT_EDIT');
   seen.add(e.requestId);return {requestId:e.requestId,type:e.type,time:e.time,void:e.void};
  }).filter(function(e){var r=known.get(e.requestId);return e.void||e.type!==r.type||e.time!==r.time;}).sort(function(a,b){return a.requestId.localeCompare(b.requestId);});
  var previous=new Map((base.manuals||[]).map(function(r){return [r.requestId,r];}));seen=new Set();
  var manuals=form.manuals.map(function(m,i){
   if(!m||Object.keys(m).some(function(k){return !['requestId','type','time'].includes(k);})||!TYPES.includes(m.type)||!/^([01]\d|2[0-3]):[0-5]\d$/.test(m.time||''))throw Error('MAINT_MANUAL');
   var id=m.requestId||form.requestId.replace('V2_MTX_','V2_MAINT_')+'_'+String(i+1).padStart(2,'0');
   if(m.requestId&&!previous.has(id)||seen.has(id))throw Error('MAINT_MANUAL_ID');seen.add(id);
   var old=previous.get(id);return {requestId:id,type:m.type,time:m.time,precision:'MINUTE',submittedAt:old?old.submittedAt:base.now,updatedAt:base.now};
  });
  var entry={employeeId:base.employee.employeeId,company:base.employee.company,date:base.date,reason:form.reason.trim(),edits:edits,manuals:manuals};
  var actual=effective(base.originals,entry),events=actual.map(function(r){return {time:r.time,type:r.type,origin:'NORMAL'};})
   .concat(manuals.map(function(r){return {time:r.time+':00',type:r.type,origin:'ADMIN'};}))
   .concat((base.approvedMissing||[]).map(function(r){return {time:r.body.time+':00',type:r.body.type,origin:'APPROVED_MISSING'};}))
   .sort(function(a,b){return a.time.localeCompare(b.time);});
  if(!events.length)throw Error('MAINT_EMPTY_DAY');if(form.date===today&&events.some(function(e){return Date.parse(form.date+'T'+e.time+'+08:00')>Date.parse(base.now);}))throw Error('MAINT_FUTURE_TIME');
  var state='NONE',warnings=[],segment=1;
  events.forEach(function(e,i){if(i&&events[i-1].time===e.time)throw Error('MAINT_SAME_TIME');if(state==='CLOSED')throw Error('MAINT_AFTER_END');
   if(e.type==='上班'){if(state!=='NONE')throw Error('MAINT_DUPLICATE_IN');state='INSIDE';}
   else if(e.type==='中途離開'){if(state!=='INSIDE')throw Error('MAINT_LEAVE_ORDER');state='OUTSIDE';}
   else if(e.type==='返回'){if(state!=='OUTSIDE')throw Error('MAINT_RETURN_ORDER');state='INSIDE';segment++;}
   else {if(state==='NONE')throw Error('MAINT_START_REQUIRED');if(state==='OUTSIDE')throw Error('MAINT_RETURN_REQUIRED');state='CLOSED';}
   e.segment=segment;
  });
  if(state!=='CLOSED')warnings.push('當日尚缺下班紀錄。');
  if(base.duplicateLeave)warnings.push('此日有內容相同的已核准請假單，請另行核對，避免人資重複計假。');
  actual.forEach(function(r){var e=events.filter(function(x){return x.origin==='NORMAL'&&x.time===r.time&&x.type===r.type;})[0];r.segment=e.segment;});
  return {entry:entry,normal:actual,sequence:events,warnings:warnings};
 }
 return {TYPES:TYPES,day:day,effective:effective,prepare:prepare};
})();
var STAFF_MAINT_HEADERS_=['TX_ID','DAY_KEY','VERSION','ROW_JSON','UTC_TIME','PREV_HASH','CONTENT_HASH','OPERATOR_ID'];
function staffMaintHash_(value){return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(value),Utilities.Charset.UTF_8).map(function(b){return ('0'+((b+256)%256).toString(16)).slice(-2);}).join('');}
function staffMaintActive_(cfg){return cfg.p.getProperty('STAFF_MAINTENANCE_ENABLED')==='enabled'&&cfg.p.getProperty('STAFF_MAINTENANCE_HAS_RECORDS')==='yes';}
function staffMaintAudit_(cfg,book,key){
 var sh=staffSheet_(book,'V2_出勤更正流水',STAFF_MAINT_HEADERS_),raw;
 if(key){var found=sh.getRange('B2:B').createTextFinder(key).matchEntireCell(true).findAll().map(function(c){return c.getRow();});raw=staffSelectedRows_(sh,found,8).map(function(x){return x.values;});}
 else raw=sh.getLastRow()>1?sh.getRange(2,1,sh.getLastRow()-1,8).getValues():[];
 var latest=new Map(),ids=new Set();raw.forEach(function(r){
  var e=JSON.parse(r[3]),prior=latest.get(String(r[1])),version=prior?prior.version+1:1,prev=prior?prior.hash:'ROOT';
  if(ids.has(String(r[0]))||e.requestId!==r[0]||r[1]!==e.employeeId+'|'+e.date||Number(r[2])!==version||r[5]!==prev||r[7]!==e.actorId||e.version!==version||r[4]!==e.utc||r[6]!==staffMaintHash_([r[0],r[1],version,r[3],r[4],r[5],r[7]]))throw Error('MAINT_AUDIT_INVALID');
  ids.add(String(r[0]));latest.set(String(r[1]),{entry:e,version:version,hash:r[6]});
 });return {sheet:sh,rows:raw,latest:latest};
}
function staffMaintOriginals_(cfg,book,employee,date,audit){
 var sh=staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']);
 var rows=staffClockScopedNormalRows_(sh,{date:date,requestId:''}).map(function(r){var x=JSON.parse(r[1]);staffCheckRow_(x,staffTables_(cfg));return x;}).filter(function(r){return r.employeeId===employee.employeeId&&r.date===date;});
 var legacy=staffLegacyClocksDay_(cfg,staffTables_(cfg),date).filter(function(r){return r.employeeId===employee.employeeId;});
 var known=new Set(rows.concat(legacy).map(function(r){return r.requestId;}));
 if(audit)(audit.entry.originals||[]).forEach(function(r){if(r.source==='LINE'&&!known.has(r.requestId)){legacy.push(r);known.add(r.requestId);}});
 return rows.concat(legacy).sort(function(a,b){return a.time.localeCompare(b.time)||a.requestId.localeCompare(b.requestId);});
}
function staffMaintManualRecords_(cfg,book,scope){
 if(!staffMaintActive_(cfg))return [];
 var rows=[];staffMaintAudit_(cfg,book,scope?scope.employeeId+'|'+scope.date:null).latest.forEach(function(last){var e=last.entry;e.manuals.forEach(function(m){rows.push({requestId:m.requestId,kind:'MISSING',employeeId:e.employeeId,company:e.company,body:{date:e.date,type:m.type,time:m.time,reason:'管理者補登：'+e.reason},status:'APPROVED',origin:'ADMIN',sourceLabel:'管理者補登',submittedAt:m.submittedAt,reviewedAt:e.utc,reviewedBy:e.actorId,fingerprint:'ADMIN:'+last.hash});});});return rows;
}
function staffMaintClockRows_(cfg,book,rows,scope){
 if(!staffMaintActive_(cfg))return rows;
 var audit=scope?staffMaintAudit_(cfg,book,scope.employeeId+'|'+scope.date):staffMaintAudit_(cfg,book),result=rows.slice();
 audit.latest.forEach(function(last){var e=last.entry;if(cfg._clockReadScope&&cfg._clockReadScope.date!==e.date)return;
  var originals=result.filter(function(r){return r.employeeId===e.employeeId&&r.date===e.date;}),ids=new Set(originals.map(function(r){return r.requestId;}));
  e.originals.filter(function(r){return r.source==='LINE';}).forEach(function(r){if(!ids.has(r.requestId)){originals.push(r);ids.add(r.requestId);}});
  var corrected=V2Maintenance.effective(originals,e),timeline=corrected.map(function(r){return {r:r,type:r.type,time:r.time};}).concat(e.manuals.map(function(m){return {type:m.type,time:m.time+':00'};})).sort(function(a,b){return a.time.localeCompare(b.time);}),segment=1;timeline.forEach(function(event){if(event.type==='返回')segment++;if(event.r)event.r.segment=segment;});result=result.filter(function(r){return !(r.employeeId===e.employeeId&&r.date===e.date);}).concat(corrected);
 });return result;
}
function staffMaintSequence_(cfg,book,normal,employee){
 if(!staffMaintActive_(cfg))return normal;
 var sequence=normal.concat(staffMaintManualRecords_(cfg,book,employee&&cfg._clockReadScope?{employeeId:employee.employeeId,date:cfg._clockReadScope.date}:null).filter(function(r){return !cfg._clockReadScope||r.body.date===cfg._clockReadScope.date;}).map(function(r){return {requestId:r.requestId,kind:'CLOCK',employeeId:r.employeeId,company:r.company,date:r.body.date,time:r.body.time+':00',type:r.body.type,source:'ADMIN',shiftCode:(normal.find(function(n){return n.employeeId===r.employeeId&&n.date===r.body.date&&n.type==='上班';})||{}).shiftCode||'STANDARD',segment:1};}));var groups={};sequence.slice().sort(function(a,b){return a.time.localeCompare(b.time);}).forEach(function(r){var key=r.employeeId+'|'+r.date;groups[key]=groups[key]||1;if(r.type==='返回')groups[key]++;r.segment=groups[key];});return sequence;
}
function staffMaintNormalExport_(entry,originals,roster){
 var normal=V2Maintenance.effective(originals,entry),events=normal.map(function(r){return {r:r,time:r.time,type:r.type};}).concat(entry.manuals.map(function(m){return {time:m.time+':00',type:m.type};})).sort(function(a,b){return a.time.localeCompare(b.time);}),segment=1;
 events.forEach(function(e){if(e.type==='返回')segment++;if(e.r)e.r.segment=segment;});
 var table=V2StaffExport.tables({ledger:[V2StaffJournal.HEADERS],normal:normal},{employees:roster}).tables.clock;
 table.slice(1).forEach(function(r,i){var n=normal[i];if(n.maintenance){r[9]+='；管理者更正：'+entry.reason;r[0]=entry.date.replaceAll('-','/')+' '+n.time;if(n.source==='LINE')r[10]='LINE_管理者更正';}});return table.slice(1);
}
function staffMaintMergeViews_(cfg,book,existing,incoming,kind,normalizers){
 if(!staffMaintActive_(cfg)||kind==='leaves')return V2StaffUnifiedViews.merge(existing,incoming,kind,normalizers);
 var state=staffMaintAudit_(cfg,book),keys=state.latest,roster=cfg._clockRequestRoster||book.getSheetByName('員工資料').getDataRange().getValues().slice(1).filter(function(r){return String(r[0]).trim();}).map(function(r){return {employeeId:String(r[0]).trim(),name:String(r[1]).trim(),company:String(r[4]).trim()};});
 function key(r){var v=r[1],s=v instanceof Date?Utilities.formatDate(v,'Asia/Taipei','yyyy-MM-dd'):String(v).replaceAll('/','-').slice(0,10);return String(r[3])+'|'+s;}
 if(kind==='clock'){
  var kept=existing.filter(function(r,i){return i===0||!keys.has(key(r));}),fresh=incoming.filter(function(r,i){return i===0||!keys.has(key(r));}),merged=V2StaffUnifiedViews.merge(kept,fresh,kind,normalizers);
  keys.forEach(function(last){var e=last.entry,employee=roster.filter(function(r){return r.employeeId===e.employeeId;})[0];var originals=staffMaintOriginals_(cfg,book,employee,e.date,last);merged=merged.concat(staffMaintNormalExport_(e,originals,roster));});cfg._maintProjectionMayShrink=true;return merged;
 }
 var kept=existing.filter(function(r,i){return i===0||!/^V2_MAINT_/.test(String(r[0]));}),merged=V2StaffUnifiedViews.merge(kept,incoming,kind,normalizers);
 keys.forEach(function(last){var e=last.entry,employee=roster.filter(function(r){return r.employeeId===e.employeeId;})[0];e.manuals.forEach(function(m){merged.push([m.requestId,e.employeeId,employee.name,e.date.replaceAll('-','/'),employee.company,m.type,m.time,'管理者補登：'+e.reason,'核准',staffMaintLocal_(m.submittedAt),e.actorName,staffMaintLocal_(e.utc),e.date.replaceAll('-','/')+' '+m.time]);});});cfg._maintProjectionMayShrink=true;return merged;
}
