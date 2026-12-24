'use strict';
window.NfcSpeedTiming=(function(){
 const node=id=>document.getElementById(id),now=()=>performance.now();let start=0,active=false,done=false,timer=null,marks=[],requests={},punchAt=null;
 const phases={configuration:'載入設定與員工資料',schemaValidation:'欄位結構核對',nfcOriginalRead:'讀取感應原紀錄',dayOriginalRead:'讀取當日原紀錄',legacyDayRead:'讀取既有出勤',correctionOverlay:'套用出勤更正',manualSequence:'核對補登順序',clockPolicy:'計算可打卡類型',journalOpen:'開啟憑證紀錄表',credentialJournalRead:'讀取及核對憑證紀錄',credentialJournalAppend:'保存並回讀感應紀錄',missingRequestRead:'讀取補打卡申請',normalSaveReadback:'保存並回讀打卡原單',attendanceProjectionReadback:'更新並核對雲端出勤表',projectionBatch:'整批更新並核對出勤顯示與班別',journalRead:'讀取憑證流水',dayAndLegacyRead:'讀取當日與既有出勤'};
 const valid=n=>Number.isFinite(n)&&n>=0&&n<=3600000,seconds=n=>(n/1000).toFixed(2)+'秒';
 function publish(){const target=node('speedTimings');if(target)target.textContent=marks.join('\n');}
 function line(value){marks.push(value);if(marks.length>120)marks.shift();publish();}
 function mark(name,serverMs){line(name+'：'+seconds(Math.max(0,now()-start))+(valid(serverMs)?'（服務處理 '+seconds(serverMs)+'）':''));}
 function scan(navigation){clearTimeout(timer);start=navigation?0:now();marks=[];requests={};punchAt=null;active=false;done=false;if(node('saveGoal'))node('saveGoal').textContent='第二段：按打卡後，才開始計算保存等待。';mark('讀到本次感應');}
 function begin(){if(active)return;active=true;mark('開始自動驗證');node('speedGoal').textContent='正在驗證，目標10秒內可選打卡。';timer=setTimeout(()=>{if(!done)node('speedGoal').textContent='本頁已超過10秒，仍在確認，這次尚未達標。';},Math.max(0,10000-(now()-start)));}
 function ready(){if(!active||done)return;done=true;clearTimeout(timer);const elapsed=Math.max(0,now()-start);mark('打卡按鈕可操作');node('speedGoal').textContent='本頁 '+seconds(elapsed)+'可選打卡。'+(elapsed<=10000?'本頁計時達標；完整感應流程請自行計時。':'本頁計時未達10秒目標。');}
 function unavailable(){if(!active||done)return;done=true;clearTimeout(timer);mark('感應驗證完成（無可打卡類型）');node('speedGoal').textContent='感應已驗證，但今天已完成測試下班，沒有可選打卡類型；這次不作可選打卡速度驗收。';}
 function request(operation){requests[operation]=now();mark(operation+'送出');}
 function reply(operation,timing){
  const at=requests[operation];delete requests[operation];
  mark(operation+'回覆',timing?.serverMs);if(valid(at))line('  本次往返等待：'+seconds(Math.max(0,now()-at))+'（含連線、傳輸與手機處理）');
  const b=timing?.breakdown;
  if(!b||b.operation!==operation||!['20261221-stages1','20261221-stages2','20261223-projectbatch1','20261224-originalbatch1'].includes(b.version||'')||!b.spans||typeof b.spans!=='object'){line('  服務分段：本次未取得，原因未確認。');return;}
  if(valid(b.contextMs))line('  副本服務內合計：'+seconds(b.contextMs));
  if(valid(b.lockWaitMs))line('  等待資料鎖定：'+seconds(b.lockWaitMs));
  if(valid(b.lockHeldMs))line('  鎖定期間：'+seconds(b.lockHeldMs));
  Object.entries(phases).forEach(([key,label])=>{const value=b.spans[key];if(value&&valid(value.ms)&&Number.isSafeInteger(value.calls)&&value.calls>=1&&value.calls<=10000)line('  '+label+'：'+seconds(value.ms)+'／'+value.calls+'次');});
  if(Number.isSafeInteger(timing.batchSize)&&timing.batchSize>=1&&timing.batchSize<=10)line('  本批保存請求：'+timing.batchSize+'筆');
  if(b.sharedSpans&&typeof b.sharedSpans==='object')Object.entries(phases).forEach(([key,label])=>{const value=b.sharedSpans[key];if(value&&valid(value.ms)&&Number.isSafeInteger(value.calls)&&value.calls>=1&&value.calls<=10000)line('  共用階段・'+label+'：'+seconds(value.ms)+'／'+value.calls+'次');});
  line('  部分階段包含其他階段，不能直接相加。');
 }
 function punchBegin(){punchAt=now();if(node('saveGoal'))node('saveGoal').textContent='第二段：正在等待可核對的保存回覆……';}
 function saved(projection){if(!node('saveGoal'))return;node('saveGoal').textContent=punchAt===null?'原單已核對；本頁沒有原按鈕的起始計時。':'第二段：按打卡至保存回覆已核對 '+seconds(Math.max(0,now()-punchAt))+'。';if(projection==='PENDING')node('saveGoal').textContent+='原單已保存，雲端顯示仍待更新。';punchAt=null;}
 function unresolved(){if(node('saveGoal'))node('saveGoal').textContent='第二段：尚未收到可核對的保存回覆，請依提示查核原單。';}
 function setupCopy(){const button=node('copyTimings');if(!button)return;button.addEventListener('click',async()=>{try{await navigator.clipboard.writeText(['NFC副本計時 20261224-round2',node('speedGoal')?.textContent||'',node('saveGoal')?.textContent||'',...marks].join('\n'));button.textContent='計時摘要已複製';}catch(_){button.textContent='無法複製，請截圖計時明細';}});}
 setupCopy();return {scan,begin,mark,ready,unavailable,request,reply,punchBegin,saved,unresolved};
})();
