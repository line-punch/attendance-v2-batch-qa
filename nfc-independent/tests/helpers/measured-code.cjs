'use strict';
const assert=require('node:assert/strict');
function measured(source,history=0,scenario=''){
 const marker='return nfcCall(r);';assert.equal(source.split(marker).length,2);
 source=source.replace(marker,'var token=Metrics.begin(operation);try{return nfcCall(r);}finally{Metrics.end(token);}');
 const insert="  gps(A,'上班','V2_GPS_'+'a'.repeat(32));";assert.equal(source.split(insert).length,2);
 const seed=`
 var seedRows=[];
 for(var k=0;k<${history};k++){
  var r={requestId:'V2_GPS_HISTORY_'+String(k).padStart(16,'0'),kind:'CLOCK',employeeId:A,company:'A',date:'2026-11-01',time:'08:'+String(Math.floor(k/60)%60).padStart(2,'0')+':'+String(k%60).padStart(2,'0'),utcTime:'2026-11-01T00:30:00.000Z',type:'上班',source:'GPS',siteCode:'A1',siteName:'共用現場 A',shiftCode:'STANDARD',segment:1,distanceMeters:2,accuracyMeters:1};
  seedRows.push([r.requestId,JSON.stringify(r),r.utcTime]);
 }
 if(seedRows.length){smokeBook.getSheetByName('V2_正常打卡').getRange(2,1,seedRows.length,3).setValues(seedRows);var exported=V2StaffExport.tables({ledger:[V2StaffJournal.HEADERS],normal:seedRows.map(function(r){return JSON.parse(r[1]);})},{employees:[{employeeId:A,name:'隔離甲',company:'A'}]}).tables.clock;smokeBook.getSheetByName('打卡紀錄').getRange(1,1,exported.length,12).setValues(exported);}
 requireOk('native-profile-open',request(A,'PROFILE',{}));
 `;
 source=source.replace(insert,seed+insert);
 source=source.replace('view.length===5',`view.length===${5+history}`).replace("filter(function(r){return r[10]==='GPS';}).length===2",`filter(function(r){return r[10]==='GPS';}).length===${2+history}`).replace('normal.length===6&&finalView.length===6',`normal.length===${6+history}&&finalView.length===${6+history}`);
 source=source.replace("  requireOk('native-revoke'",scenario+"\n  requireOk('native-revoke'");
 return source;
}
module.exports={measured};
