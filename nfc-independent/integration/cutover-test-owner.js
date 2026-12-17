'use strict';
// Owner-only private handover. No private packet is returned or logged.
// After freezing, rerun immediately before formal activation to refresh the
// replay floor once previous test executions have drained.
function nfcFreezeCard01ForFormalOwner() {
  var email=Session.getActiveUser().getEmail();
  if(!email||email!==Session.getEffectiveUser().getEmail())throw Error('OWNER_REQUIRED');
  var p=PropertiesService.getScriptProperties();
  if(p.getProperty('NFC_MODE')!=='ISOLATED_TEST')throw Error('TEST_MODE_REQUIRED');
  var tags=JSON.parse(p.getProperty('NFC_TEST_TAGS')||'{}'),tag=tags.CARD01;
  if(!tag||tag.uid!=='0432223A9B2390'||tag.profile!=='PICC_ENCRYPTED_EMPTY_MAC'||!/^[a-f0-9]{32}$/i.test(tag.metaKey||'')||!/^[a-f0-9]{32}$/i.test(tag.readKey||''))throw Error('CARD01_CONFIG_REQUIRED');
  // Stop future test scans before taking the final high-water mark.
  tag.enabled=false;p.setProperty('NFC_TEST_TAGS',JSON.stringify(tags));
  var packet=nfcStore_().transaction(function(events){
    var previous=JSON.parse(p.getProperty('NFC_FORMAL_CUTOVER_PACKET')||'null'),floor=previous?previous.tag.replayFloor:-1;
    if(!Number.isInteger(floor)||floor< -1)throw Error('CUTOVER_PACKET_INVALID');
    events.forEach(function(event){if(event.kind==='CLAIM'&&event.data.tagId==='CARD01'){
      if(!Number.isInteger(event.data.counter)||event.data.counter<0||event.data.counter>0xffffff)throw Error('CUTOVER_COUNTER_INVALID');
      floor=Math.max(floor,event.data.counter);
    }});
    return {v:1,tagId:'CARD01',tag:{enabled:true,profile:tag.profile,uid:tag.uid,metaKey:tag.metaKey,readKey:tag.readKey,replayFloor:floor,siteCodes:['YC1','YT1']},preparedAt:new Date().toISOString()};
  });
  var serialized=JSON.stringify(packet);p.setProperty('NFC_FORMAL_CUTOVER_PACKET',serialized);
  if(p.getProperty('NFC_FORMAL_CUTOVER_PACKET')!==serialized)throw Error('CUTOVER_NOT_SAVED');
  console.log(JSON.stringify({event:'CARD01_FORMAL_HANDOVER_READY',privatePacketSaved:true,testCardEnabled:false,replayFloor:packet.tag.replayFloor,productionWrites:0}));
}
