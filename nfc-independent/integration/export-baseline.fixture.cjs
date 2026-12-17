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
  if(row.kind!=='CLOCK'||!(row.source==='GPS'||row.source==='LINE'&&row.legacy===true)||!['上班','下班','中途離開','返回'].includes(row.type)||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||!/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(row.time)||!row.requestId||used.has(row.requestId)||daily.has(key)||!(row.source==='LINE'&&row.legacy===true&&row.distanceMeters===null)&&(!Number.isFinite(row.distanceMeters)||row.distanceMeters<0))throw Error('EXPORT_NORMAL_INVALID');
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
