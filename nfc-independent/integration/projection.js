'use strict';
// Repairable projection into the original 打卡紀錄 layout. The normal ledger
// is authoritative; retries rebuild through the existing idempotent merger.
// Leave, missing applications and salary queries are never projected here.
function staffNfcEnsureProjection_(cfg,book,id) {
  if(!/^V2_NFC_[a-f0-9]{32}$/.test(id||''))throw Error('NFC_REQUEST_INVALID');
  var normal=staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']),count=normal.getLastRow()-1;
  var found=count>0?normal.getRange(2,1,count,1).createTextFinder(id).matchEntireCell(true).matchCase(true).findAll():[];
  if(found.length!==1)throw Error('NFC_ORIGINAL_REQUIRED');
  var original=normal.getRange(found[0].getRow(),1,1,3).getValues()[0],row=JSON.parse(original[1]);
  if(original[0]!==id||!NfcRecordEvidence.valid(row))throw Error('NFC_ORIGINAL_INVALID');
  staffCheckRow_(row,staffTables_(cfg));
  // Same helper as the existing formal clock projection, with onlyClock=true.
  staffProjectBaseViews_(cfg,book,true,false);
  if(['enabled','drain'].indexOf(cfg.p.getProperty('STAFF_SHIFT_ENABLED'))<0)return;
  staffLock_(function(){
    if(!staffNfcEnabled_(cfg))throw Error('NFC_DISABLED');
    var headers=['員工ID','日期','類型','當日班別','原申請編號'],sheet=book.getSheetByName('V2_每日班別');
    if(!sheet){sheet=book.insertSheet('V2_每日班別');sheet.getRange(1,1,1,5).setValues([headers]);}
    if(sheet.getLastColumn()!==5||JSON.stringify(sheet.getRange(1,1,1,5).getValues()[0])!==JSON.stringify(headers))throw Error('NFC_SHIFT_SCHEMA_INVALID');
    var existing=sheet.getLastRow()>1?sheet.getRange(2,5,sheet.getLastRow()-1,1).createTextFinder(id).matchEntireCell(true).matchCase(true).findAll():[];
    if(existing.length>1)throw Error('NFC_SHIFT_DUPLICATE');
    var expected=[row.employeeId,row.date,row.type,row.shiftCode,row.requestId];
    function same(values){return String(values[0])===expected[0]&&(values[1] instanceof Date?Utilities.formatDate(values[1],'Asia/Taipei','yyyy-MM-dd'):String(values[1]).replaceAll('/','-'))===expected[1]&&values.slice(2).every(function(value,i){return String(value)===String(expected[i+2]);});}
    if(existing.length){if(!same(sheet.getRange(existing[0].getRow(),1,1,5).getValues()[0]))throw Error('NFC_SHIFT_CONFLICT');return;}
    var at=sheet.getLastRow()+1;sheet.getRange(at,1,1,5).setValues([expected]);SpreadsheetApp.flush();
    if(!same(sheet.getRange(at,1,1,5).getValues()[0]))throw Error('NFC_SHIFT_READBACK_UNKNOWN');
  });
}
