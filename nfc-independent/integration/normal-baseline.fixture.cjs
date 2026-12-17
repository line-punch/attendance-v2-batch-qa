function staffNormal_(cfg,book){
 var sh=staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']);
 if(cfg._clockRequestMemo)cfg._clockNormalSheet=sh;
 function run(write,fn){var execute=function(){
  // Request-local snapshots exist only while this exclusive lock is held.
  var data=null,legacy=null,normal=null;
  function read(){
   if(!data)data=staffTables_(cfg);
   if(normal===null){var count=sh.getLastRow()-1;
    var raw=cfg._clockReadScope?staffClockScopedNormalRows_(sh,cfg._clockReadScope):count>0?sh.getRange(2,1,count,3).getValues():[];
    normal=raw.map(function(r){var x=JSON.parse(r[1]);staffCheckRow_(x,data);if(x.requestId!==r[0]||x.kind!=='CLOCK'||x.source!=='GPS')throw Error('STAFF_NORMAL_INVALID');return x;});
   }
   if(legacy===null)legacy=cfg._clockReadScope?staffLegacyClocksDay_(cfg,data,cfg._clockReadScope.date):staffLegacyClocks_(cfg,data);
   return normal.concat(legacy);
  }
  function hasClockInRequest(employee,date){
   // Read the latest request state inside the checkout lock, without acquiring it twice.
   var journal=staffSheet_(book,'V2_申請流水',V2StaffJournal.HEADERS),count=journal.getLastRow()-1;
   if(count<=0)return false;
   var latest=V2StaffJournal.decode(journal.getRange(2,1,count,8).getValues()).latest;
   for(var row of latest.values()){
    if(row.kind==='MISSING'&&row.employeeId===employee.employeeId&&staffCompanyCompatible_(employee,row)&&
     row.body.type==='上班'&&row.body.date===date&&['PENDING','APPROVED'].includes(row.status))return true;
   }
   return false;
  }
  return fn({list:function(employee){return staffMaintClockRows_(cfg,book,read(),employee&&cfg._clockReadScope?{employeeId:employee.employeeId,date:cfg._clockReadScope.date}:null);},sequenceList:function(employee,rows){return staffMaintSequence_(cfg,book,rows,employee);},hasClockInRequest:hasClockInRequest,create:function(x){
   if(!write||!staffCanWrite_(cfg))throw Error('STAFF_WRITE_DISABLED');
   staffCheckRow_(x,staffTables_(cfg));
   if(x.kind!=='CLOCK'||x.source!=='GPS'||read().some(function(r){return r.requestId===x.requestId;}))throw Error('STAFF_NORMAL_INVALID');
   var rowIndex=sh.getLastRow()+1,serialized=JSON.stringify(x),utc=new Date().toISOString();
   sh.getRange(rowIndex,1,1,3).setValues([[x.requestId,serialized,utc]]);SpreadsheetApp.flush();
   var saved=sh.getRange(rowIndex,1,1,3).getValues()[0];
   if(saved[0]!==x.requestId||saved[1]!==serialized||saved[2]!==utc)throw Error('STAFF_READBACK_UNKNOWN');
   normal.push(JSON.parse(serialized));cfg._clockWrittenNormal={row:JSON.parse(serialized),serialized:serialized,rowIndex:rowIndex};
  }});
 };return write?staffLock_(execute,cfg._clockTiming):execute();}
 return {read:function(fn){return run(false,fn);},transaction:function(fn){return run(true,fn);}};
}
