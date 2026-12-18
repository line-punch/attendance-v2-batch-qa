'use strict';
function patch(source){
 const needle='return fn({originals:read,list:';
 if(source.split(needle).length!==2)throw Error('PERFORMANCE_NORMAL_CONTRACT_CHANGED');
 const create="if(!write||!staffCanWrite_(cfg))throw Error('STAFF_WRITE_DISABLED');";
 if(source.split(create).length!==2)throw Error('PERFORMANCE_WRITE_CONTRACT_CHANGED');
 return source.replace(needle,'return fn({originals:read,nfcOriginals:function(){return staffNfcOriginalRows_(cfg,sh);},list:').replace(create,create+'\n   if(cfg._nfcScopedRead)staffNfcAssertReadDay_(cfg);');
}
module.exports={patch};
