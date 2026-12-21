'use strict';
window.NfcSpeedTiming=(function(){
 const node=id=>document.getElementById(id),now=()=>performance.now();let start=0,active=false,done=false,timer=null,marks=[];
 function publish(){node('speedTimings').textContent=marks.map(m=>m.name+'：'+(m.at/1000).toFixed(2)+'秒'+(Number.isFinite(m.serverMs)?'（服務處理 '+(m.serverMs/1000).toFixed(2)+'秒）':'')).join('\n');}
 function mark(name,serverMs){marks.push({name,at:Math.max(0,now()-start),serverMs});if(marks.length>24)marks.shift();publish();}
 function scan(navigation){clearTimeout(timer);start=navigation?0:now();marks=[];active=false;done=false;mark('讀到本次感應');}
 function begin(){if(active)return;active=true;mark('開始自動驗證');node('speedGoal').textContent='正在驗證，目標10秒內可選打卡。';timer=setTimeout(()=>{if(!done)node('speedGoal').textContent='本頁已超過10秒，仍在確認，這次尚未達標。';},Math.max(0,10000-(now()-start)));}
 function ready(){if(!active||done)return;done=true;clearTimeout(timer);mark('打卡按鈕可操作');const seconds=(Math.max(0,now()-start)/1000).toFixed(2);node('speedGoal').textContent='本頁 '+seconds+' 秒可選打卡。'+(Number(seconds)<=10?'本頁計時達標；完整感應流程請自行計時。':'本頁計時未達10秒目標。');}
 return {scan,begin,mark,ready};
})();
