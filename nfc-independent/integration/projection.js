'use strict';
// Project only the exact immutable NFC original. Replays repair this original,
// preserving all unrelated rows and the existing natural-key conflict rules.
function staffNfcEnsureProjection_(cfg,book,id) {
  if(!/^V2_NFC_[a-f0-9]{32}$/.test(id||''))throw Error('NFC_REQUEST_INVALID');
  var cached=cfg._clockWrittenNormal,row;
  if(cached&&cached.row.requestId===id&&cached.serialized===JSON.stringify(cached.row))row=cached.row;
  else {
    var normal=staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']),count=normal.getLastRow()-1;
    var found=count>0?normal.getRange(2,1,count,1).createTextFinder(id).matchEntireCell(true).matchCase(true).findAll():[];
    if(found.length!==1)throw Error('NFC_ORIGINAL_REQUIRED');
    var original=normal.getRange(found[0].getRow(),1,1,3).getValues()[0];row=JSON.parse(original[1]);
    if(original[0]!==id)throw Error('NFC_ORIGINAL_INVALID');
  }
  if(!NfcRecordEvidence.valid(row))throw Error('NFC_ORIGINAL_INVALID');
  staffCheckRow_(row,staffTables_(cfg));
  var maintenanceFallback=false;
  var result=staffLock_(function(){
    if(!staffNfcEnabled_(cfg)||!staffCanWrite_(cfg))throw Error('NFC_DISABLED');
    // Check inside the same write lock as administrator corrections. A day
    // with an audit must use the established overlay/void projection, never
    // append an immutable old time over its corrected or voided display.
    if(typeof staffMaintActive_==='function'&&staffMaintActive_(cfg)){
      var key=row.employeeId+'|'+row.date,audit=staffMaintAudit_(cfg,book,key);
      if(audit.latest.has(key)){maintenanceFallback=true;return;}
    }
    var roster=cfg._clockRequestRoster;if(!roster)throw Error('CLOCK_ROSTER_UNCONFIRMED');
    var incoming=V2StaffExport.tables({ledger:[V2StaffJournal.HEADERS],normal:[row]},{employees:roster}).tables.clock;
    var view=book.getSheetByName('打卡紀錄');if(!view)throw Error('UNIFIED_VIEW_MISSING');
    var width=view.getLastColumn(),header=view.getRange(1,1,1,width).getValues()[0],expand=width===11&&JSON.stringify(header)===JSON.stringify(incoming[0].slice(0,11));
    if(!expand&&(width!==12||JSON.stringify(header)!==JSON.stringify(incoming[0])))throw Error('STAFF_PROJECTION_SCHEMA_INVALID');
    var selected=staffSelectedRows_(view,staffDayMatches_(view,row.date),width),existing=[incoming[0]];
    selected.forEach(function(item){existing.push(expand?item.values.concat(''):item.values);});
    var merged=V2StaffUnifiedViews.merge(existing,incoming,'clock',staffProjectionNormalizers_());
    if(merged.length<existing.length||merged.length>existing.length+1)throw Error('NFC_PROJECTION_PLAN_INVALID');
    if(expand)view.getRange(1,12).setValue(incoming[0][11]);
    merged.slice(1).forEach(function(value,i){
      if(i<selected.length&&staffClockViewRowsEqual_(value,existing[i+1]))return;
      var at=i<selected.length?selected[i].rowIndex:view.getLastRow()+1;
      view.getRange(at,1,1,12).setValues([value]);SpreadsheetApp.flush();
      if(!staffClockViewRowsEqual_(view.getRange(at,1,1,12).getValues()[0],value))throw Error('CLOCK_VIEW_READBACK_UNKNOWN');
    });
    return staffNfcEnsureShift_(cfg,book,row);
  },cfg._clockTiming);
  if(!maintenanceFallback)return result;
  // The established helper acquires and rereads under its own exclusive
  // lock. Do not nest locks or cache an audit snapshot between these calls.
  staffProjectBaseViews_(cfg,book,true,false);
  return staffLock_(function(){
    if(!staffNfcEnabled_(cfg)||!staffCanWrite_(cfg))throw Error('NFC_DISABLED');
    return staffNfcEnsureShift_(cfg,book,row);
  },cfg._clockTiming);
}
function staffNfcEnsureShift_(cfg,book,row){
    if(['enabled','drain'].indexOf(cfg.p.getProperty('STAFF_SHIFT_ENABLED'))<0)return;
    var headers=['員工ID','日期','類型','當日班別','原申請編號'],sheet=book.getSheetByName('V2_每日班別');
    if(!sheet){sheet=book.insertSheet('V2_每日班別');sheet.getRange(1,1,1,5).setValues([headers]);}
    if(sheet.getLastColumn()!==5||JSON.stringify(sheet.getRange(1,1,1,5).getValues()[0])!==JSON.stringify(headers)||!['STANDARD','EARLY'].includes(row.shiftCode))throw Error('NFC_SHIFT_SCHEMA_INVALID');
    var existingShift=sheet.getLastRow()>1?sheet.getRange(2,5,sheet.getLastRow()-1,1).createTextFinder(row.requestId).matchEntireCell(true).matchCase(true).findAll():[];
    if(existingShift.length>1)throw Error('NFC_SHIFT_DUPLICATE');
    var expected=[row.employeeId,row.date,row.type,row.shiftCode,row.requestId];
    function same(values){return String(values[0])===expected[0]&&(values[1] instanceof Date?Utilities.formatDate(values[1],'Asia/Taipei','yyyy-MM-dd'):String(values[1]).replaceAll('/','-'))===expected[1]&&values.slice(2).every(function(value,i){return String(value)===String(expected[i+2]);});}
    if(existingShift.length){if(!same(sheet.getRange(existingShift[0].getRow(),1,1,5).getValues()[0]))throw Error('NFC_SHIFT_CONFLICT');return;}
    var index=sheet.getLastRow()+1;sheet.getRange(index,1,1,5).setValues([expected]);SpreadsheetApp.flush();
    if(!same(sheet.getRange(index,1,1,5).getValues()[0]))throw Error('NFC_SHIFT_READBACK_UNKNOWN');
}

