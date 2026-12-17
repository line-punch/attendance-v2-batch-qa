// Embedded inside the owner-only function, with only synthetic employees and
// new private workbooks. None of these properties reach the deployed service.
var smokeValues={},smokeBook,smokeCfg,loseNextNfcWrite=false;
var smokeProps={getProperty:function(key){return Object.prototype.hasOwnProperty.call(smokeValues,key)?smokeValues[key]:null;},setProperty:function(key,value){smokeValues[key]=value;}};
function staffSettings_(){if(!smokeCfg)throw Error('SMOKE_NOT_READY');return {p:smokeProps,source:smokeCfg.source,target:smokeCfg.target,unified:true,enabled:true,write:true};}
function staffShiftIds_(){return [];}
function staffMaintClockRows_(cfg,book,rows){return rows;}
function staffMaintSequence_(cfg,book,rows){return rows;}
function staffLeaveVoidMerge_(cfg,book,existing,incoming,kind,normalizers){return V2StaffUnifiedViews.merge(existing,incoming,kind,normalizers);}
function runNfcFormalCloudSmoke_(){
  var checks=[];
  function check(label,condition){if(!condition)throw Error('SMOKE_FAILED:'+label);checks.push(label);}
  smokeBook=SpreadsheetApp.create('LINE打卡系統');
  var id=smokeBook.getId();
  if(id==='1353BWbxaznbJIXFTJNQs33EjXE0p9A6ZQLRjZQU2DtE')throw Error('PRODUCTION_BOOK_FORBIDDEN');
  outerSmokeProperties.setProperty('NFC_FORMAL_SMOKE_CLOCK_BOOK',id);
  var A='NFC_FIXTURE_A',B='NFC_FIXTURE_B',subA='U'+'1'.repeat(32),subB='U'+'2'.repeat(32);
  function add(name,rows){var sheet=smokeBook.getSheetByName(name)||smokeBook.insertSheet(name);sheet.getRange(1,1,rows.length,rows[0].length).setValues(rows);return sheet;}
  smokeBook.getSheets()[0].setName('員工資料');
  add('員工資料',[V2StaffTables.HEADERS.employees,[A,'隔離甲','',''+subA,'A','隔離','在職','A1'],[B,'隔離乙','',''+subB,'B','隔離','在職','B1']]);
  add('上班地點',[V2StaffTables.HEADERS.sites,['A1','共用現場 A','A','1,1',50],['B1','共用現場 B','B','1,1',50]]);
  add('審核通知名單',[V2StaffTables.HEADERS.assignments]);
  add('V2_正常打卡',[['REQUEST_ID','ROW_JSON','UTC_TIME']]);add('V2_申請流水',[V2StaffJournal.HEADERS]);
  add('打卡紀錄',[['時間戳記','日期','時間','員工ID','姓名','類型','地點代碼','地點名稱','GPS','備註','來源','出勤段次']]);
  SpreadsheetApp.flush();
  smokeCfg={source:id,target:id};
  smokeValues={STAFF_ENABLED:'enabled',STAFF_WRITE_ENABLED:'enabled',STAFF_LEGACY_CUTOVER_CONFIRMED:'yes',STAFF_START_UTC:'2020-01-01T00:00:00Z',STAFF_NFC_ENABLED:'pilot',STAFF_NFC_READERS_READY:'yes',STAFF_NFC_PILOT_IDS:JSON.stringify([A,B]),STAFF_NFC_ADMIN_KEY:'a3'.repeat(32),STAFF_NFC_TAGS:JSON.stringify({SMOKE_SHARED:{enabled:true,profile:'PICC_ENCRYPTED_EMPTY_MAC',uid:'04DE5F1EACC040',metaKey:'23'.repeat(16),readKey:'51'.repeat(16),replayFloor:-1,siteCodes:['A1','B1']}})};
  // Preparation is a separate owner action. It never activates the pilot.
  smokeValues.STAFF_NFC_ENABLED='off';staffNfcPrepareOwner();
  outerSmokeProperties.setProperty('NFC_FORMAL_SMOKE_CREDENTIAL_BOOK',smokeValues.STAFF_NFC_CREDENTIAL_BOOK);
  check('prepare-keeps-feature-off',smokeValues.STAFF_NFC_ENABLED==='off');smokeValues.STAFF_NFC_ENABLED='pilot';
  var nativeNormal=staffNormal_;
  staffNormal_=function(cfg,book){var base=nativeNormal(cfg,book);return {read:base.read,transaction:function(fn){return base.transaction(function(tx){var wrapped=Object.assign({},tx,{create:function(row){tx.create(row);if(loseNextNfcWrite&&row.source==='NFC'){loseNextNfcWrite=false;throw Error('SIMULATED_REPLY_LOSS_AFTER_DURABLE_WRITE');}}});return fn(wrapped);});}};};
  var phones={},serial=0;
  function request(employeeId,operation,args,requestId){var phone=phones[employeeId],r={v:1,deviceId:phone.id,requestId:requestId||'V2_NFC_'+String(++serial).padStart(32,'0'),operation:operation,args:args||{},issuedAt:Date.now()};r.signature=staffNfcSign_(phone.key,NfcUnifiedService.canonical(r));return nfcCall(r);}
  function requireOk(label,reply){if(!reply||!reply.ok)throw Error('SMOKE_FAILED:'+label+':'+(reply&&reply.code||'NO_REPLY'));check(label,true);return reply.result;}
  function enroll(employeeId,number){var nonce=String(number).repeat(32),code=requireOk('owner-code-'+number,nfcOwnerIssueCode(employeeId,nonce)).code;phones[employeeId]={id:'SMOKE_DEVICE_'+String(number).repeat(24),key:String(number+2).repeat(64)};requireOk('native-enroll-'+number,request(employeeId,'ENROLL',{code:code,keyHex:phones[employeeId].key}));}
  function proof(counter){var config=staffNfcConfig_((function(){var cfg=staffSettings_();cfg._clockRequestMemo=true;return cfg;})()),tag=config.tags.SMOKE_SHARED;
    var bytes=[counter&255,(counter>>>8)&255,(counter>>>16)&255],plain=[199].concat(NfcCrypto.bytes(tag.uid,7),bytes,[0,0,0,0,0]);
    var e=NfcCrypto.hex(NfcCrypto.block(NfcCrypto.bytes(tag.metaKey,16),plain));
    var session=NfcCrypto.cmac(NfcCrypto.bytes(tag.readKey,16),NfcCrypto.bytes('3CC300010080',6).concat(NfcCrypto.bytes(tag.uid,7),bytes));
    var c=NfcCrypto.hex(NfcCrypto.cmac(session,[]).filter(function(_,i){return i%2===1;}));return {tagId:'SMOKE_SHARED',e:e,c:c};}
  function claim(employeeId,counter){return requireOk('native-claim-'+counter,request(employeeId,'CLAIM',proof(counter))).grantId;}
  function punch(employeeId,type,grantId,requestId){return request(employeeId,'PUNCH',{grantId:grantId,type:type,expectedDate:new Date(Date.now()+8*3600000).toISOString().slice(0,10)},requestId);}
  function gps(employeeId,type,requestId){var cfg=staffSettings_();cfg._clockRequestMemo=true;cfg._clockTiming={};var book=staffBook_(cfg),result=V2StaffClock.create({normalStore:staffNormal_(cfg,book),verifyLine:function(){return {source:'VERIFIED_LINE_ID_TOKEN',sub:employeeId===A?subA:subB};},loadTables:function(){return staffTables_(cfg);},clock:{now:function(){var date=new Date(),local=new Date(Date.now()+8*3600000).toISOString();return {epochMs:Date.now(),date:local.slice(0,10),time:local.slice(11,19),utc:date.toISOString()};}},flags:{GPS_CLOCK:true},shiftEligibleIds:[]}).handle({operation:'GPS_CLOCK',args:{requestId:requestId,type:type,capturedAt:Date.now(),lat:1,lng:1,accuracy:1}});requireOk('native-gps-'+type,result);staffProjectSavedClock_(cfg,book,result.request.requestId);return result;}
  enroll(A,1);enroll(B,2);
  gps(A,'上班','V2_GPS_'+'a'.repeat(32));advanceSmokeTime(60000);
  var savedA=requireOk('gps-in-nfc-out',punch(A,'下班',claim(A,1)));
  check('native-original-view-current',savedA.exportProjection==='CURRENT');advanceSmokeTime(60000);
  var savedB=requireOk('nfc-in-other-company',punch(B,'上班',claim(B,2)));
  check('shared-card-own-company',savedB.company==='B'&&savedB.siteCode==='B1');advanceSmokeTime(60000);
  gps(B,'下班','V2_GPS_'+'b'.repeat(32));
  var view=smokeBook.getSheetByName('打卡紀錄').getDataRange().getValues();
  check('four-original-view-rows',view.length===5);
  check('both-sources-in-original-layout',view.slice(1).filter(function(r){return r[10]==='GPS';}).length===2&&view.slice(1).filter(function(r){return r[10]==='NFC';}).length===2);
  check('nfc-has-no-fake-distance',view.slice(1).filter(function(r){return r[10]==='NFC';}).every(function(r){return r[8]===''&&r[9]==='';}));
  advanceSmokeTime(86400000);var grant=claim(A,3),lostId='V2_NFC_'+'c'.repeat(32);loseNextNfcWrite=true;
  check('native-durable-lost-reply',punch(A,'上班',grant,lostId).code==='RESULT_UNKNOWN');
  var found=requireOk('native-original-lookup',request(A,'LOOKUP',{requestId:lostId}));check('native-view-repair',found.exportProjection==='CURRENT');
  check('native-same-id-retry',punch(A,'上班',grant,lostId).duplicate===true);
  check('native-used-grant-rejected',punch(A,'上班',grant).code==='SCAN_REQUIRED');
  check('native-tag-replay-rejected',request(A,'CLAIM',proof(3)).code==='TAG_REPLAY');
  requireOk('native-revoke',nfcOwnerRevoke(phones[A].id));check('native-revoked-phone-denied',request(A,'PROFILE',{}).code==='AUTH_REQUIRED');
  var normal=smokeBook.getSheetByName('V2_正常打卡').getDataRange().getValues(),finalView=smokeBook.getSheetByName('打卡紀錄').getDataRange().getValues();
  check('native-no-duplicate-normal-or-view',normal.length===6&&finalView.length===6);
  return {environment:'SYNTHETIC_NATIVE_SHEETS_COPY',checks:checks,normalRows:normal.length-1,viewRows:finalView.length-1,productionWrites:0,realEmployeesUsed:false,gpsAuthenticationMockedForOwnerTest:true,physicalTagPreviouslyTestedSeparately:true};
}
