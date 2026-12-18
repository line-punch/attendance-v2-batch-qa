'use strict';
function patch(source){
 const needle='return fn({originals:read,list:';
 if(source.split(needle).length!==2)throw Error('PERFORMANCE_NORMAL_CONTRACT_CHANGED');
 const create="if(!write||!staffCanWrite_(cfg))throw Error('STAFF_WRITE_DISABLED');";
 if(source.split(create).length!==2)throw Error('PERFORMANCE_WRITE_CONTRACT_CHANGED');
 let out=source.replace(needle,'return fn({originals:read,nfcOriginals:function(){return staffNfcOriginalRows_(cfg,sh);},list:').replace(create,create+'\n   if(cfg._nfcScopedRead)staffNfcAssertReadDay_(cfg);');
 const header="var sh=staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']);\n if(cfg._clockRequestMemo)cfg._clockNormalSheet=sh;\n function run(write,fn){var execute=function(){";
 if(out.split(header).length!==2)throw Error('PERFORMANCE_NORMAL_HEADER_CONTRACT_CHANGED');
 out=out.replace(header,"var sh;\n function run(write,fn){var execute=function(){\n  sh=staffSheet_(book,'V2_正常打卡',['REQUEST_ID','ROW_JSON','UTC_TIME']);\n  if(cfg._clockRequestMemo)cfg._clockNormalSheet=sh;");
 const lock='function staffLock_(fn,timing){';
 if(out.split(lock).length!==2)throw Error('PERFORMANCE_LOCK_CONTRACT_CHANGED');
 out=out.replace(lock,lock+"if(timing&&timing._nfcExclusiveLease===true)return fn();");
 const from=out.indexOf('function staffProjectBaseViews_('),to=out.indexOf('\nfunction ',from+1);
 if(from<0||to<0)throw Error('PERFORMANCE_PROJECTION_CONTRACT_CHANGED');
 var projection=out.slice(from,to),ending=' });\n}';
 if(projection.split(ending).length!==2)throw Error('PERFORMANCE_PROJECTION_LOCK_END_CHANGED');
 projection=projection.replace(ending,' },cfg._clockTiming);\n}');
 out=out.slice(0,from)+projection+out.slice(to);return out;
}
module.exports={patch};
