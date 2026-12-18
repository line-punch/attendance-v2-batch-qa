'use strict';
const fs=require('node:fs'),path=require('node:path');
function withMaintenance(source){
 const real=fs.readFileSync(path.join(__dirname,'../fixtures/maintenance-baseline.fixture.cjs'),'utf8');
 source=source.replace('function staffMaintClockRows_(cfg,book,rows){return rows;}','').replace('function staffMaintSequence_(cfg,book,rows){return rows;}','');
 source=source.replace('function staffLeaveVoidMerge_(cfg,book,existing,incoming,kind,normalizers){return V2StaffUnifiedViews.merge(existing,incoming,kind,normalizers);}', 'function staffLeaveVoidMerge_(cfg,book,existing,incoming,kind,normalizers){return staffMaintMergeViews_(cfg,book,existing,incoming,kind,normalizers);}');
 source=source.replace('function runNfcFormalCloudSmoke_(){',real+'\nfunction runNfcFormalCloudSmoke_(){');
 return source;
}
const writer=`
 function correction(employeeId,date,edits,manuals){
  var cfg=staffSettings_();cfg._clockRequestMemo=true;staffTables_(cfg);
  var sheet=smokeBook.getSheetByName('V2_出勤更正流水');if(!sheet)sheet=smokeBook.insertSheet('V2_出勤更正流水');if(sheet.getLastRow()===0)sheet.getRange(1,1,1,8).setValues([STAFF_MAINT_HEADERS_]);
  var employee=cfg._clockRequestRoster.find(function(p){return p.employeeId===employeeId;}),audit=staffMaintAudit_(cfg,smokeBook,employeeId+'|'+date),prior=audit.latest.get(employeeId+'|'+date);
  var originals=staffMaintOriginals_(cfg,smokeBook,employee,date,prior),tx='V2_MTX_'+String(sheet.getLastRow()).padStart(32,'0'),revision='fixture_revision';
  var base={employee:employee,date:date,originals:originals,manuals:prior?prior.entry.manuals:[],now:new Date().toISOString(),revision:revision};
  var plan=V2Maintenance.prepare(base,{employeeId:employeeId,date:date,revision:revision,requestId:tx,reason:'隔離測試管理者補正',edits:edits||[],manuals:manuals||[]},new Date(Date.now()+8*3600000).toISOString().slice(0,10));
  var version=prior?prior.version+1:1,prev=prior?prior.hash:'ROOT',entry=Object.assign(plan.entry,{requestId:tx,version:version,originals:originals,actorId:A,actorName:'隔離甲',utc:new Date().toISOString()});
  var json=JSON.stringify(entry),row=[tx,employeeId+'|'+date,version,json,entry.utc,prev,'',A];row[6]=staffMaintHash_([row[0],row[1],version,row[3],row[4],row[5],row[7]]);sheet.getRange(sheet.getLastRow()+1,1,1,8).setValues([row]);
  smokeValues.STAFF_MAINTENANCE_ENABLED='enabled';smokeValues.STAFF_MAINTENANCE_HAS_RECORDS='yes';SpreadsheetApp.flush();
  staffProjectBaseViews_(cfg,smokeBook,true,false);return entry;
 }
`;
module.exports={withMaintenance,writer};
