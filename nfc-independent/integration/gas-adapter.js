'use strict';
// Formal integration candidate. Default OFF. No setup can enable the pilot.
function staffNfcOwner_() {
  var active=Session.getActiveUser().getEmail();
  return !!active&&active===Session.getEffectiveUser().getEmail();
}
function staffNfcHash_(value) {
  return NfcCrypto.hex(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,value,Utilities.Charset.UTF_8)).toLowerCase();
}
function staffNfcSign_(key,value) {
  return NfcCrypto.hex(Utilities.computeHmacSha256Signature(Utilities.newBlob(value).getBytes(),NfcCrypto.bytes(key,32))).toLowerCase();
}
function staffNfcConfig_(cfg) {
  var p=cfg.p,data=staffTables_(cfg),roster=cfg._clockRequestRoster;
  if(!roster)throw Error('NFC_ROSTER_UNAVAILABLE');
  var pilot=JSON.parse(p.getProperty('STAFF_NFC_PILOT_IDS')||'[]'),tags=JSON.parse(p.getProperty('STAFF_NFC_TAGS')||'{}'),key=p.getProperty('STAFF_NFC_ADMIN_KEY');
  if(!Array.isArray(pilot)||!pilot.length||new Set(pilot).size!==pilot.length||pilot.some(function(id){return typeof id!=='string'||/^TEST/.test(id);})||!/^[a-f0-9]{64}$/.test(key||'')||/^0+$/.test(key))throw Error('NFC_CONFIG_INVALID');
  var shifts=staffShiftIds_(cfg),employees={};
  data.bindings.employees.forEach(function(e){var named=roster.filter(function(r){return r.employeeId===e.employeeId;});if(named.length!==1)throw Error('NFC_ROSTER_INVALID');employees[e.employeeId]=Object.assign({},e,{name:named[0].name,shiftEligible:shifts.indexOf(e.employeeId)>=0});});
  if(pilot.some(function(id){return !employees[id]||!employees[id].active;}))throw Error('NFC_PILOT_INVALID');
  Object.keys(tags).forEach(function(id){var tag=tags[id];if(!/^[A-Za-z0-9_-]{1,50}$/.test(id)||tag.profile!=='PICC_ENCRYPTED_EMPTY_MAC'||!/^[a-f0-9]{14}$/i.test(tag.uid||'')||!/^[a-f0-9]{32}$/i.test(tag.metaKey||'')||!/^[a-f0-9]{32}$/i.test(tag.readKey||'')||/^0+$/.test(tag.metaKey)||/^0+$/.test(tag.readKey)||tag.metaKey===tag.readKey||!Number.isInteger(tag.replayFloor)||tag.replayFloor< -1||tag.replayFloor>0xffffff||!Array.isArray(tag.siteCodes)||!tag.siteCodes.length||tag.siteCodes.some(function(code){return !data.sites.some(function(site){return site.code===code;});}))throw Error('NFC_TAG_CONFIG_INVALID');});
  if(!Object.keys(tags).length)throw Error('NFC_TAG_CONFIG_INVALID');
  return {environment:'STAFF_NFC_CANDIDATE',adminId:'STAFF_NFC_OWNER_V1',adminKey:key,pilotEmployeeIds:pilot,employees:employees,sites:data.sites,tags:tags,shiftDrain:p.getProperty('STAFF_SHIFT_ENABLED')==='drain'};
}
function staffNfcEnabled_(cfg) {
  return cfg.p.getProperty('STAFF_NFC_ENABLED')==='pilot'&&cfg.p.getProperty('STAFF_NFC_READERS_READY')==='yes'&&staffCanWrite_(cfg);
}
function staffNfcJournal_(cfg) {
  var id=cfg.p.getProperty('STAFF_NFC_CREDENTIAL_BOOK');
  if(!id||id===cfg.source||id===cfg.target)throw Error('NFC_CREDENTIAL_BOOK_REQUIRED');
  var book=SpreadsheetApp.openById(id);
  if(book.getName()!=='YC_NFC_PRIVATE_CREDENTIALS_V1')throw Error('NFC_CREDENTIAL_BOOK_INVALID');
  var sheet=staffSheet_(book,'NFC手機憑證流水',['EVENT_ID','EVENT_JSON','SHA256']);
  return {read:function(){
    var values=sheet.getLastRow()>1?sheet.getRange(2,1,sheet.getLastRow()-1,3).getValues():[];
    return values.map(function(row){if(staffNfcHash_(row[1])!==row[2])throw Error('NFC_JOURNAL_INTEGRITY');var event=JSON.parse(row[1]);if(event.id!==row[0])throw Error('NFC_JOURNAL_INTEGRITY');return event;});
  },append:function(event){
    if(!staffNfcEnabled_(cfg))throw Error('NFC_DISABLED');
    if(event.kind==='CLAIM')staffNfcAssertReadDay_(cfg);
    var serialized=JSON.stringify(event);if(serialized.length>30000)throw Error('NFC_EVENT_TOO_LARGE');
    var at=sheet.getLastRow()+1,row=[event.id,serialized,staffNfcHash_(serialized)];
    sheet.getRange(at,1,1,3).setNumberFormat('@').setValues([row]);SpreadsheetApp.flush();
    if(JSON.stringify(sheet.getRange(at,1,1,3).getValues()[0])!==JSON.stringify(row))throw Error('NFC_RESULT_UNKNOWN');
  }};
}
function nfcCall(request) {
  try {
    if(!request||JSON.stringify(request).length>8192)throw Error('NFC_REQUEST_INVALID');
    var cfg=staffSettings_();if(!staffNfcEnabled_(cfg))return {ok:false,code:'FEATURE_DISABLED'};cfg._clockRequestMemo=true;cfg._clockTiming={};
    function execute(){
      if(!staffNfcEnabled_(cfg))return {ok:false,code:'FEATURE_DISABLED'};
    if(['PROFILE','CLAIM','PUNCH','LOOKUP'].indexOf(request.operation)>=0){
      cfg._nfcScopedRead=true;cfg._clockReadScope={date:Utilities.formatDate(new Date(),'Asia/Taipei','yyyy-MM-dd'),requestId:request.operation==='LOOKUP'?request.args&&request.args.requestId:request.requestId};
    }
    var config=staffNfcConfig_(cfg),book=staffBook_(cfg);
    var store=NfcSharedStore.create({normalStore:staffNormal_(cfg,book),journal:staffNfcJournal_(cfg),companyCompatible:staffCompanyCompatible_});
    var service=NfcUnifiedService.create({store:store,config:config,now:function(){staffNfcAssertReadDay_(cfg);return Date.now();},crypto:{equal:NfcCrypto.equal,sha256:staffNfcHash_,hmac:staffNfcSign_}});
    var result=service.handle(request);
    if(result.ok&&result.result&&result.result.source==='NFC'&&['PUNCH','LOOKUP'].indexOf(request.operation)>=0){
      try {staffNfcEnsureProjection_(cfg,book,result.result.requestId);result.result.exportProjection='CURRENT';}
      catch(_){result.result.exportProjection='PENDING';}
    }
    return result;
    }
    if(request.operation==='IDENTITY')return execute();
    // Create the adapters and read their Sheets headers only after acquiring
    // the shared lock. Sheets can otherwise cache a pre-lock empty range,
    // even when a later TextFinder already sees another request's new row.
    // Keep original save, correction overlay and view readback in one lease.
    return staffLock_(function(){
      cfg._clockTiming._nfcExclusiveLease=true;
      try{return execute();}finally{delete cfg._clockTiming._nfcExclusiveLease;}
    },cfg._clockTiming);
  } catch(_){return {ok:false,code:'SERVICE_UNAVAILABLE'};}
}
function nfcOwnerRoster() {
  if(!staffNfcOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  try {var cfg=staffSettings_();cfg._clockRequestMemo=true;var config=staffNfcConfig_(cfg);
    return {ok:true,result:{enabled:staffNfcEnabled_(cfg),employees:config.pilotEmployeeIds.map(function(id){var e=config.employees[id];return {employeeId:id,name:e.name,company:e.company};})}};
  }catch(_){return {ok:false,code:'SERVICE_UNAVAILABLE'};}
}
function nfcOwnerIssueCode(employeeId,requestId) {
  if(!staffNfcOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  if(!/^[a-f0-9]{32}$/.test(requestId||''))return {ok:false,code:'INVALID_INPUT'};
  try {var cfg=staffSettings_();if(!staffNfcEnabled_(cfg))return {ok:false,code:'FEATURE_DISABLED'};
    cfg._clockRequestMemo=true;var config=staffNfcConfig_(cfg);
    if(config.pilotEmployeeIds.indexOf(employeeId)<0)return {ok:false,code:'EMPLOYEE_DISABLED'};
    var code=staffNfcSign_(config.adminKey,'staff-phone-code-v1|'+employeeId+'|'+requestId);
    var request={v:1,deviceId:config.adminId,requestId:'V2_NFC_OWNER_'+requestId,operation:'ISSUE',args:{employeeId:employeeId,codeHash:staffNfcHash_(code)},issuedAt:Date.now()};
    request.signature=staffNfcSign_(config.adminKey,NfcUnifiedService.canonical(request));
    var result=nfcCall(request);return result.ok?{ok:true,result:{code:code,employeeId:employeeId}}:result;
  }catch(_){return {ok:false,code:'SERVICE_UNAVAILABLE'};}
}
function nfcOwnerDevices() {
  if(!staffNfcOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  return staffNfcOwnerOperation_('DEVICES',{});
}
function nfcOwnerRevoke(deviceId) {
  if(!staffNfcOwner_())return {ok:false,code:'OWNER_REQUIRED'};
  if(!/^[A-Za-z0-9_-]{16,80}$/.test(deviceId||''))return {ok:false,code:'INVALID_INPUT'};
  return staffNfcOwnerOperation_('REVOKE',{deviceId:deviceId});
}
function staffNfcOwnerOperation_(operation,args) {
  try {var cfg=staffSettings_();cfg._clockRequestMemo=true;var config=staffNfcConfig_(cfg);
    var request={v:1,deviceId:config.adminId,requestId:'V2_NFC_OWNER_'+Utilities.getUuid().replace(/-/g,''),operation:operation,args:args,issuedAt:Date.now()};
    request.signature=staffNfcSign_(config.adminKey,NfcUnifiedService.canonical(request));return nfcCall(request);
  }catch(_){return {ok:false,code:'SERVICE_UNAVAILABLE'};}
}
function staffNfcPrepareOwner() {
  if(!staffNfcOwner_())throw Error('OWNER_REQUIRED');
  var cfg=staffSettings_();cfg._clockRequestMemo=true;staffBook_(cfg);staffNfcConfig_(cfg);
  if(cfg.p.getProperty('STAFF_NFC_ENABLED')==='pilot')throw Error('NFC_ALREADY_ENABLED');
  var id=cfg.p.getProperty('STAFF_NFC_CREDENTIAL_BOOK');
  if(id){staffNfcJournal_(cfg);console.log('NFC credential store already prepared; activation unchanged.');return;}
  var book=SpreadsheetApp.create('YC_NFC_PRIVATE_CREDENTIALS_V1'),sheet=book.getSheets()[0];sheet.setName('NFC手機憑證流水');
  sheet.getRange(1,1,1,3).setValues([['EVENT_ID','EVENT_JSON','SHA256']]);sheet.setFrozenRows(1);SpreadsheetApp.flush();
  cfg.p.setProperty('STAFF_NFC_CREDENTIAL_BOOK',book.getId());
  console.log('NFC credential store prepared; activation remains OFF.');
}
function staffNfcBridge_(event) {
  var channel=String(event.parameter.channel||'');if(!/^[a-f0-9]{48}$/.test(channel))return HtmlService.createHtmlOutput('請從 NFC 備援打卡頁進入。');
  var origin='https://line-punch.github.io';
  var html='<!doctype html><meta charset="utf-8"><script>const origin='+JSON.stringify(origin)+',channel='+JSON.stringify(channel)+';'+
    'window.addEventListener("message",event=>{if(event.origin!==origin||event.source!==window.top||!event.data||event.data.channel!==channel||event.data.kind!=="NFC_CALL")return;'+
    'const id=event.data.id;if(typeof id!=="string"||!/^[a-f0-9]{32}$/.test(id))return;'+
    'google.script.run.withSuccessHandler(result=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result},origin)).withFailureHandler(()=>window.top.postMessage({kind:"NFC_REPLY",channel,id,result:{ok:false,code:"SERVICE_UNAVAILABLE"}},origin)).nfcCall(event.data.request);'+
    '});window.top.postMessage({kind:"NFC_READY",channel},origin);<\/script>';
  return HtmlService.createHtmlOutput(html).setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

// Request-local day scope only. Credentials and all consumed NFC originals are
// still freshly read under the same exclusive GPS/NFC write lock.
function staffNfcAssertReadDay_(cfg){
 if(cfg._nfcScopedRead&&Utilities.formatDate(new Date(),'Asia/Taipei','yyyy-MM-dd')!==cfg._clockReadScope.date){var error=Error('CLOCK_DAY_CHANGED');error.code='CLOCK_DAY_CHANGED';throw error;}
}
function staffNfcOriginalRows_(cfg,sheet){
 var count=sheet.getLastRow()-1;if(count<=0)return [];
 var indices=sheet.getRange(2,1,count,1).createTextFinder('^V2_NFC_').useRegularExpression(true).matchCase(true).findAll().map(function(range){return range.getRow();});
 var data=staffTables_(cfg);
 return staffSelectedRows_(sheet,indices,3).map(function(item){var values=item.values,row=JSON.parse(values[1]);staffCheckRow_(row,data);if(values[0]!==row.requestId||!NfcRecordEvidence.valid(row))throw Error('STAFF_NORMAL_INVALID');return row;});
}
