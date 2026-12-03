"use strict";
/* TEST001 QA ONLY. NOT DEPLOYED. No production URLs or passwords embedded. */
(function(){
if(new URLSearchParams(location.search).get("page")==="maintenance"){window.startAttendanceMaintenance();return;}

const LIFF_ID=String(window.V2_QA_LIFF_ID||"");
const BRIDGE="YC_V2_STAFF_V1";
const $=id=>document.getElementById(id);
if(window.V2_QA_ENDPOINT){$("endpoint").value=window.V2_QA_ENDPOINT;$("endpoint").readOnly=true;}
let loggedIn=false,busy=false,uiBusy=false,pendingWrite=null,draftOperation=null;
let reviewEntry=null,reviewLoaded=false,reviewLinkInvalid=false;
function renderStaffQueue(result){const box=$("staffPending");box.replaceChildren();const rows=result&&Array.isArray(result.pending)?result.pending:[];if(!rows.length){box.textContent="目前沒有待審核申請。";return;}for(const r of rows){const item=document.createElement("p"),button=document.createElement("button");item.textContent=r.employeeId+"｜"+(r.kind==="LEAVE"?"請假 "+r.startDate+"～"+r.endDate:"補打卡 "+r.date+" "+r.type+" "+r.time);button.type="button";button.textContent="查看這張申請";button.addEventListener("click",async()=>{if(busy||unknownWrite)return;reviewEntry={requestId:r.requestId,decision:"REVIEW"};reviewLoaded=false;$("hrRequestId").value=r.requestId;$("hrRequestId").readOnly=true;await execute("HR_STATUS");});box.append(item,button);}}
function prepareReviewEntry(){
 if(!window.V2QAReviewEntry||!window.location)return;
 try{
  const target=window.V2QAReviewEntry.read(window.location.href);if(!target)return;
  if(pendingWrite&&pendingWrite.operation==="HR_REVIEW"&&pendingWrite.requestId!==target.requestId)
   throw Error("尚有另一筆審核結果待核對，請先查原單，不能切換新審核。");
  reviewEntry=target;$("hrRequestId").value=target.requestId;$("hrRequestId").readOnly=true;
  $("reviewPanel").open=true;
  $("reviewTitle").textContent="主管審核";
  $("myLeaves").hidden=true;$("hrPending").hidden=true;
  $("hrStatus").textContent="查詢這張申請";
  $("hrApprove").textContent="確認核准";$("hrReject").textContent="確認駁回";
  $("identity").textContent=loggedIn?"已登入 LINE；仍需伺服器核對審核權限。":"請先登入 LINE，再查詢這張申請。";
  $("reviewHint").textContent="主管審核｜原單："+target.requestId+"。請先登入並按「查原審核單」，核對資料後再按「"+
   (target.decision==="APPROVE"?"核准":"駁回")+"」。開啟連結不會自動審核。";
 }catch(e){reviewLinkInvalid=true;status(e.message,"error");}
}
async function reviewFromButton(decision){
 if(reviewLinkInvalid){status("審核連結無效，不能送出。","error");return;}
 if(!reviewEntry||!reviewLoaded||$("hrRequestId").value!==reviewEntry.requestId){
  status("請先按「查原審核單」，由伺服器核對審核權限及原單後再處理。","error");return;
 }
 return execute("HR_REVIEW",{write:true,decision});
}
const punchButtons=[["clockIn","上班"],["clockLeave","中途離開"],["clockOut","下班"],["clockReturn","返回"]];
const clockButtons=[...punchButtons.map(([id])=>id),"confirmMissingClock"];
function availableStaffPunches(){
 return staffShiftPolicy?.date===localToday()?staffShiftPolicy.allowedClockTypes:null;
}
function staffPunchBlockReason(type){
 if(!loggedIn)return "請先確認 LINE 登入。";
 if(unknownWrite)return "上一筆操作結果待確認，請回到該功能重新整理紀錄。";
 const available=availableStaffPunches();
 if(!available)return "今天的打卡狀態尚未確認，請按「重新整理當月紀錄」。";
 if(available.includes(type))return "";
 if(!available.length)return "今天的打卡已結束。";
 if(available.includes("上班"))return type==="下班"?"請先打「上班」。如果忘了打卡，送出當天的「上班」補打卡申請後即可打下班。":"請先打「上班」。";
 if(type==="上班")return "今天已打過「上班」。";
 if(type==="返回")return "請先打「中途離開」。";
 return "請先打「中途返回」，才能下班或再次中途離開。若誤按或漏打，請聯絡管理者更正。";
}
function applyStaffClockButtons(){
 const available=availableStaffPunches();
 for(const [id,type] of punchButtons){
  const button=$(id);
  button.disabled=busy||uiBusy;
  button.setAttribute("aria-disabled",String(button.disabled||!!staffPunchBlockReason(type)));
 }
 let message;
 if(!loggedIn)message="請先確認 LINE 登入，才能查詢今天可用的打卡操作。";
 else if(unknownWrite)message="上一筆操作結果待確認，請回到該功能重新整理紀錄。";
 else if(!available)message="今天的打卡狀態尚未確認，可按「重新整理當月紀錄」再查一次。";
 else if(staffShiftPolicy?.hasClockInRequest&&available.includes("下班"))message="今天已有上班補打卡申請，可以先打「下班」，補卡仍會照常審核。";
 else if(available.includes("上班"))message="請先打「上班」，其他打卡按鈕目前無法使用。";
 else if(available.includes("返回"))message="已打中途離開，必須先按「中途返回」才能下班。若誤按或漏打，請聯絡管理者更正，請勿補按不實的返回時間。";
 else if(available.length)message="外出請按「中途離開」，出勤結束請按「下班」。離開後才能打中途返回。";
 else message="今天的打卡已結束，四顆按鈕今天都無法再使用。";
 const hint=$("clockActionHint");
 if(hint.textContent!==message)hint.textContent=message;
}
const writeButtons=new Set([...clockButtons,"submitLeave","submitMissing","hrApprove","hrReject","newId","newLeave","newMissing"]);
let confirmedForms={};
try{confirmedForms=JSON.parse(sessionStorage.getItem("yc_staff_v2_confirmed_forms")||"{}")||{};}catch(_){}
const formConfig={LEAVE_REQUEST:["submitLeave","leaveReceipt","leaveFields"],MISSING_REQUEST:["submitMissing","missingReceipt","missingFields"]};
function confirmForm(op,id){
 if(!formConfig[op]||!/^[A-Za-z0-9_-]{12,80}$/.test(String(id||"")))return;
 confirmedForms[op]=id;
 try{sessionStorage.setItem("yc_staff_v2_confirmed_forms",JSON.stringify(confirmedForms));}catch(_){}
 const [button,receipt,fields]=formConfig[op];
 $(fields).hidden=false;
 for(const field of (op==='LEAVE_REQUEST'?['start','end','leaveType','unit','fromTime','toTime','reason']:['missingDate','missingTime','missingType','missingReason'])){$(field).value='';$(field).disabled=true;}
 if(op==='LEAVE_REQUEST'){$('hourFields').hidden=true;updateLeaveTimingHint();}
 $(button).setAttribute("data-confirmed","true");
 $(button).setAttribute("data-unavailable","true");$(button).disabled=true;
 $(button).textContent="已送出（請查看紀錄）";
 $(receipt).textContent="已送出，填寫資料已清空。請到下方查詢區重新整理紀錄，查看內容與狀態。";
 $(op==='LEAVE_REQUEST'?'newLeave':'newMissing').hidden=false;
}
function onAction(id,handler,blockReason){
 const button=$(id);
 button.addEventListener("click",async()=>{
  if(uiBusy||busy)return;
  const reason=blockReason?.();
  if(reason){
   $("clockActionHint").textContent="「"+button.textContent+"」目前不能打卡。"+reason;
   if(!window.matchMedia("(prefers-reduced-motion: reduce)").matches)
    button.animate?.([{transform:"translateY(3px)"},{transform:"translateY(0)"}],{duration:160,easing:"ease-out"});
   return;
  }
  const label=button.textContent;
  const buttons=Array.from(document.querySelectorAll("button"));
  const previous=buttons.map(b=>b.disabled);
  uiBusy=true;
  buttons.forEach(b=>{b.disabled=true;});
  const shortProgress=clockButtons.includes(id)?"打卡中…":["submitLeave","submitMissing"].includes(id)?"申請上傳中…":"處理中…";
  button.textContent=shortProgress;
  button.setAttribute("aria-busy","true");button.setAttribute("data-state","busy");
  const progress=shortProgress;
  status(progress,"busy");
  try{await handler();if($("feedback").textContent===progress)
   status(unknownWrite?"仍有待核對的原申請，請先回查。":"已完成："+label,unknownWrite?"unknown":"success");}
  catch(e){status("⚠️ "+String(e&&e.message||e),"error");}
  finally{
   uiBusy=false;button.textContent=label;
   if(button.getAttribute&&button.getAttribute("data-confirmed")==="true")button.textContent="已送出（請查看紀錄）";
   button.setAttribute("aria-busy","false");button.setAttribute("data-state","idle");
   buttons.forEach((b,i)=>{b.disabled=(!writeButtons.has(b.id)&&previous[i])||!!(b.dataset&&b.dataset.unavailable==="true")||
    (unknownWrite&&writeButtons.has(b.id));});
   applyStaffClockButtons();
  }
 });
}
try{
 const saved=sessionStorage.getItem("yc_staff_v2_pending_write");
 if(saved)pendingWrite=JSON.parse(saved);
}catch(_){pendingWrite={operation:"UNKNOWN",requestId:""};}
let unknownWrite=!!pendingWrite;
let missingClockConfirmation=null;
let clockType=pendingWrite&&pendingWrite.type||"上班";
// Insert inside the employee app's existing closure, where post and verifiedToken are defined.
const hrPanel = $("pageHr"), hrStatus = $("hrQueryStatus"), hrResult = $("hrQueryResult");
const hrLoad = $("hrQueryLoad");
const hrRefresh = $("hrQueryRefresh");
const hrMaxAge = 60000;
let hrGeneration = 0, hrSession = null, hrDisplayed = null;
function hrClear() {
  hrGeneration++;
  hrSession = null;
  hrDisplayed = null;
  hrLoad.disabled = false;
  hrRefresh.hidden = true;
  hrRefresh.disabled = false;
  hrResult.replaceChildren();
  hrStatus.textContent = "";
}
new MutationObserver(() => {if (hrPanel.hidden) hrClear();}).observe(hrPanel, {attributes:true, attributeFilter:["hidden"]});
window.addEventListener("pagehide", hrClear);
document.addEventListener("visibilitychange", () => {if (document.hidden) hrClear();});
function hrSessionFor(token) {
  if (!hrSession || hrSession.token !== token || Date.now() >= hrSession.until) {
    hrClear();
    hrSession = {token, until:Date.now() + hrMaxAge, queries:new Map()};
  }
  return hrSession;
}
function hrFetch(session, month) {
  const key = month || "";
  if (session.queries.has(key)) return session.queries.get(key);
  const reading = (async () => {
    const reply = await post(validatedEndpoint($("endpoint").value), "MY_HR_QUERY", session.token, month ? {month} : {});
    if (!reply.ok || !reply.result || !reply.result.ok) {
      const messages = {HR_NOT_READY:"等候人資上傳薪資查詢檔。",HR_NO_SLIP:"這個月還沒有你的薪資單。",
        HR_NO_PROFILE:"查無本人的人資資料，請聯絡人資。",HR_LOGIN:"請使用已綁定的在職員工 LINE 帳號。"};
      throw Error(messages[reply.reason] || "讀取失敗，請稍後重試或聯絡人資。");
    }
    const data = reply.result;
    if (month && (data.month !== month || typeof data.html !== "string")) throw Error("薪資單月份無法核對。");
    if (!month && (!data.profile || !Array.isArray(data.months))) throw Error("無法讀取薪資月份。");
    if (!month && data.month && data.html) session.queries.set(data.month, Promise.resolve({ok:true, month:data.month, html:data.html}));
    return data;
  })();
  session.queries.set(key, reading);
  reading.catch(() => session.queries.delete(key));
  return reading;
}
function hrPrepare() {
  if (hrPanel.hidden || document.hidden) return;
  try {hrFetch(hrSessionFor(verifiedToken())).catch(() => {});} catch (_) {}
}
async function hrRequest(month, force = false) {
  if (hrLoad.disabled || document.hidden || hrPanel.hidden) return;
  let id = hrGeneration;
  try {
    const token = verifiedToken();
    const sameIdentity = hrSession && hrSession.token === token;
    if (force) hrClear();
    const session = hrSessionFor(token);
    // The month picker belongs to the last authenticated overview.
    // After expiry or a new identity, rebuild it from the current overview.
    if (!sameIdentity) month = undefined;
    id = ++hrGeneration;
    hrLoad.disabled = true;
    hrRefresh.disabled = true;
    hrResult.querySelectorAll("select").forEach(b => b.disabled = true);
    hrStatus.textContent = "正在讀取本人資料…";
    const overview = (!month || !hrDisplayed) ? await hrFetch(session) : null;
    if (id !== hrGeneration) return;
    if (overview && !overview.months.includes(month)) month = undefined;
    const data = month ? await hrFetch(session, month) : overview;
    if (id !== hrGeneration || document.hidden || hrPanel.hidden) return;
    if (verifiedToken() !== token) {hrClear(); return;}
    if (hrDisplayed && hrDisplayed === data) {
      hrStatus.textContent = data.month ? "" : "目前沒有你的封存薪資單。";
      return;
    }
    const oldFrame = hrResult.querySelector("iframe");
    if (oldFrame) oldFrame.remove();
    if (overview) {
      hrResult.replaceChildren();
      const p = overview.profile, box = document.createElement("dl");
      for (const [key, label] of [["id","員工編號"],["name","姓名"],["company","公司"],["title","職稱"],["hireDate","到職日"]]) {
        const term = document.createElement("dt"), value = document.createElement("dd");
        term.textContent = label; value.textContent = p[key] || "—"; box.append(term, value);
      }
      hrResult.append(box);
      if (overview.months.length) {
        const label = document.createElement("label"), select = document.createElement("select");
        label.textContent = "薪資月份 ";
        for (const m of overview.months) {
          const option = document.createElement("option");
          option.value=m; option.textContent=(Number(m.slice(0,4))-1911)+" 年 "+Number(m.slice(5))+" 月";
          select.append(option);
        }
        select.value=data.month;
        select.addEventListener("change", () => hrRequest(select.value));
        label.append(select); hrResult.append(label);
      } else hrStatus.textContent = "目前沒有你的封存薪資單。";
    }
    if (data.html) {
      const frame = document.createElement("iframe");
      frame.title = data.month + " 個人薪資單";
      frame.setAttribute("sandbox", "");
      frame.referrerPolicy = "no-referrer";
      frame.style.cssText = "width:100%;height:70vh;border:0";
      const fragment = document.createElement("template");
      fragment.innerHTML = data.html;
      const allowed = new Set("ARTICLE DIV SECTION TABLE COLGROUP COL THEAD TBODY TFOOT TR TH TD SPAN B STRONG P BR STYLE".split(" "));
      for (const node of fragment.content.querySelectorAll("*")) {
        if (!allowed.has(node.tagName)) {node.remove(); continue;}
        for (const attr of [...node.attributes]) if (!["style","class","colspan","rowspan","scope"].includes(attr.name)) node.removeAttribute(attr.name);
      }
      frame.srcdoc = '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'">' + fragment.innerHTML;
      hrResult.append(frame);
    }
    hrDisplayed = data;
    hrRefresh.hidden = false;
    if (hrStatus.textContent === "正在讀取本人資料…") hrStatus.textContent = "";
  } catch (error) {
    if (id !== hrGeneration) return;
    hrClear();
    hrStatus.textContent = String(error.message || "讀取失敗，請重新登入後再試。");
  } finally {
    if (id === hrGeneration) {
      hrRefresh.disabled = false;
      hrLoad.disabled = false;
      hrResult.querySelectorAll("select").forEach(b => b.disabled = false);
    }
  }
}
hrLoad.addEventListener("click", () => hrRequest());
hrRefresh.addEventListener("click", () => hrRequest(undefined, true));

const pages=["Clock","Leave","Missing","Hr"];
for(const page of pages){
 onAction("nav"+page,async()=>{
  for(const name of pages){
   $("page"+name).hidden=name!==page;
   $("nav"+name).setAttribute("aria-pressed",String(name===page));
  }
  if(page!=="Hr"){
   $("month").value=localToday().slice(0,7);
   $("missingMonth").value=localToday().slice(0,7);
   // Month records load only when the employee opens the record panel.
  }
 });
}
function staffReplyMessage(response,operation){
 const clock=operation==='GPS_CLOCK',write=['GPS_CLOCK','LEAVE_REQUEST','MISSING_REQUEST','HR_REVIEW'].includes(operation);
 if(response.code==='UNKNOWN'||response.persisted===null)
  return clock?'打卡結果尚未確認，請重新整理當月紀錄，先不要再打一次。':
   write?'送件結果尚未確認，請重新整理紀錄，先不要重複送出。':'紀錄暫時無法確認，請稍後重新整理。';
 if(response.code==='AUTH')return 'LINE 驗證未通過，請按「重新登入 LINE」。';
 if(response.code==='DISABLED')return '系統暫時未開放寫入，請稍後再查看；本次未寫入。';
 const messages={
  SHIFT_REQUIRED:"請先選擇主管通知的今日班別；若看不到選單，請關閉後重新開啟。",
  SHIFT_IN_NOT_CONFIRMED:"上班班別尚未確認，請聯絡人資核對；本次尚未寫入。",
  SHIFT_NOT_ALLOWED:"此帳號未開放選擇早班；本次尚未寫入。",
  SHIFT_ROLLOUT_PAUSED:"選班功能暫停新增上班卡，請聯絡人資；下班仍沿用原班別。",
  CLOCK_DAY_CLOSED:"今天已打最後一次下班卡，如有誤打請聯絡人資。",
  CLOCK_ALREADY_STARTED:"今天已經開始打卡。請依實際情況選中途離開或返回。",
  CLOCK_START_REQUIRED:"今天尚無打卡紀錄，請先打上班或聯絡人資。",
  CLOCK_LEAVE_REQUIRED:"請先打中途離開卡，再打中途返回。",
  CLOCK_RETURN_REQUIRED:"中途離開後，必須先打中途返回才能下班。若誤按或漏打，請聯絡管理者更正。",
  DUPLICATE_APPLICATION:"已有相同日期與時段的待審或已核准申請，本次不再重複送件。",
  CLOCK_MISSING_CONFIRM:"上一段有漏卡。確認後可先記錄本次時間，缺少的那一筆再申請補卡。",
  CLOCK_STATE_CHANGED:"紀錄已變更，請重新確認打卡。",
  CLOCK_ORDER_INVALID:"這次時間須晚於最後一筆打卡，請先查看紀錄。",
  ALREADY_CLOCKED:'今天已有這類打卡，請查看當月紀錄，不必重打。',
  SAME_MINUTE:'這一分鐘已有打卡，請先查看當月紀錄，不要連續重按。',
  OUT_OF_RANGE:'目前定位超出打卡地點 50 公尺範圍，本次未寫入。',
  GPS_ACCURACY:'定位精度不足，本次未寫入；請確認精確位置與定位訊號。',
  GPS_EXPIRED:'定位已過期，本次未寫入；請重新取得定位。',
  GPS_INVALID:'定位資料無效，本次未寫入；請確認手機定位設定。',
  SITE_NOT_FOUND:'查不到可用的打卡地點，請交由管理者核對。',
  NOT_FOUND:'尚未查到原申請，不能據此判定失敗；請保留原編號，不要重送。',
  REQUEST_ID_CONFLICT:'原申請編號與資料不一致，請保留編號交由管理者核對。',
  NON_WORKDAY_IN_RANGE:'申請範圍包含非工作日，請依工作日分開申請。',
  CALENDAR_OR_EVENT_REVIEW_REQUIRED:'該日期的行事曆或停班事件須人資核對，暫不能送件。',
  LEAVE_HOURS_INVALID:'請檢查請假時段：指定時數只限單日，結束時間須晚於開始時間。',
  LEAVE_BACKDATE_EXPIRED:'已超過請假日後3天的補請期限，請交由管理者補登；本次未送出。',
  LEAVE_DATES_INVALID:'請檢查開始及結束日期，結束日期不可早於開始日期。',
  CONFIG_OR_FORM:'系統設定或送出格式需核對，請聯絡管理者；本次未寫入。'
 };
 return messages[response.reason]||'本次操作未確認成功，請先重新整理紀錄，再交由管理者核對。';
}
function status(t,phase="info",publicText=null){
 $("result").textContent=t;
 $("feedback").textContent=publicText===null?String(t).split("\n")[0]:publicText;
 $("feedback").setAttribute("data-phase",phase);
 $("feedback").hidden=!$("feedback").textContent.trim();
}
function rememberWrite(value){
 // Persist BEFORE transmission; a reload must not permit a second write.
 sessionStorage.setItem("yc_staff_v2_pending_write",JSON.stringify(value));
 pendingWrite=value;unknownWrite=!!value;
}
function safeReadId(){
 try{return sessionStorage.getItem("yc_staff_v2_request_id")||""}
 catch(_){return "";}
}
function preserveId(value){
 try{sessionStorage.setItem("yc_staff_v2_request_id",value)}catch(_){}
}
$("requestId").value=safeReadId();
const today=localToday();
for(const field of ["start","end","missingDate"])$(field).value=today;
$("month").value=today.slice(0,7);
$("missingMonth").value=today.slice(0,7);
let submittedMonth=null;
for(const op of Object.keys(formConfig))if(confirmedForms[op])confirmForm(op,confirmedForms[op]);
function updateLeaveUnit(){
 const hours=$("unit").value==="HOURS";
 $("hourFields").hidden=!hours;
 $("fromTime").disabled=!hours;$("toTime").disabled=!hours;
}
$("unit").addEventListener("change",updateLeaveUnit);updateLeaveUnit();
if(pendingWrite){
 if(pendingWrite.operation==="HR_REVIEW")
  $("hrRequestId").value=pendingWrite.requestId||"";
 else $("requestId").value=pendingWrite.requestId||$("requestId").value;
 status("上次寫入尚未核對，請保留原編號並先回查："+(pendingWrite.requestId||"需管理者核對"),"unknown");
}
function freshHex(byteCount){
 if(!window.crypto||typeof window.crypto.getRandomValues!=="function")
  throw Error("此裝置無法產生安全申請編號");
 return Array.from(window.crypto.getRandomValues(new Uint8Array(byteCount)),
  x=>x.toString(16).padStart(2,"0")).join("");
}
function validatedEndpoint(raw){
 let u;
 try{u=new URL(String(raw||"").trim())}catch(_){throw Error("請填寫系統的 /exec 網址")}
 if(u.protocol!=="https:"||u.hostname!=="script.google.com"||
    !/^\/macros\/s\/[A-Za-z0-9_-]+\/exec\/?$/.test(u.pathname)||
    u.search||u.hash||u.username||u.password)
  throw Error("不可使用非 Apps Script /exec 的網址");
 if(window.V2_QA_ENDPOINT&&u.href!==window.V2_QA_ENDPOINT)
  throw Error("只能連線到已核對的員工服務 後端");
 return u.href;
}
function googleOrigin(input){
 try{
  const u=new URL(input);
  return u.protocol==="https:"&&
   (u.hostname==="script.google.com"||
    u.hostname==="script.googleusercontent.com"||
    u.hostname.endsWith(".googleusercontent.com"));
 }catch(_){return false}
}
function verifiedToken(){
 if(typeof liff==="undefined"||!loggedIn||!liff.isLoggedIn())
  throw Error("LINE 尚未登入，不可呼叫 員工服務");
 const token=liff.getIDToken();
 if(!token)throw Error("無法取得 LINE 測試 ID Token");
 return token;
}
function requestId(){
 const value=$("requestId").value.trim();
 if(!/^[A-Za-z0-9_-]{12,80}$/.test(value))
  throw Error("請先產生有效的測試申請編號");
 preserveId(value);return value;
}
// Use the same half-hour choices for both ends of a partial-day leave.
const leaveFirstSlot=17; // 08:30
const leaveLastSlot=35; // 17:30
const leaveTimeOptions=Array.from({length:leaveLastSlot-leaveFirstSlot+1},(_,index)=>{
 const slot=leaveFirstSlot+index;
 return String(Math.floor(slot/2)).padStart(2,"0")+":"+(slot%2?"30":"00");
});
for(const [id,initial] of [["fromTime","09:00"],["toTime","11:00"]]){
 const field=$(id);
 for(const time of leaveTimeOptions)field.add(new Option(time,time));
 field.value=initial;
}
function updateLeaveTimingHint(){
 const today=localToday();
 const oldest=new Date(Date.parse(today+"T00:00:00Z")-3*86400000).toISOString().slice(0,10);
 $("start").min=oldest;$("end").min=oldest;
 const start=$("start").value,reason=$("reason").value.trim();
 const late=start&&start<today;
 $("leaveTimingHint").textContent=start&&start<oldest?
  "已超過請假日後3天的補請期限，請交由管理者補登。":late?
  "這筆是假後補請，送出時原因會自動加上「(假後補請)」，仍需主管簽核。"+
   (reason?"\n送出原因：(假後補請)"+reason.replace(/^(?:\(假後補請\)\s*)+/,""):""):
  "事前或當天申請照常送件，仍需主管簽核。";
}
for(const id of ["start","end","reason"])$(id).addEventListener("input",updateLeaveTimingHint);
function requestBody(operation){
 if(["LEAVE_PREVIEW","LEAVE_REQUEST"].includes(operation)){
  updateLeaveTimingHint();
  if($("start").value&&$("start").value<$("start").min)
   throw Error("已超過請假日後3天的補請期限，請交由管理者補登。");
  if($("unit").value==="HOURS"){
   const from=$("fromTime").value,to=$("toTime").value;
   if(!leaveTimeOptions.includes(from)||!leaveTimeOptions.includes(to))
    throw Error("開始與結束時間請選 08:30～17:30 之間的整點或半點。");
   if(to<=from)throw Error("結束時間須晚於開始時間。");
  }
  return {requestId:requestId(),leaveType:$("leaveType").value,
   startDate:$("start").value,endDate:$("end").value,
   unit:$("unit").value,fromTime:$("fromTime").value,
   toTime:$("toTime").value,reason:$("reason").value};
 }
 if(operation==="MISSING_REQUEST")
  return {requestId:requestId(),date:$("missingDate").value,
   time:$("missingTime").value,type:$("missingType").value,
   reason:$("missingReason").value};
 if(operation==="LEAVE_STATUS"||operation==="MISSING_STATUS")
  return {requestId:pendingWrite&&((operation==="LEAVE_STATUS"&&pendingWrite.operation==="LEAVE_REQUEST")||(operation==="MISSING_STATUS"&&pendingWrite.operation==="MISSING_REQUEST"))?pendingWrite.requestId:requestId()};
 if(operation==="MY_LEAVES")return {month:$("month").value};
 if(operation==="MY_MISSING")return {month:$("missingMonth").value};
 if(operation==="MY_CLOCKS")return {};
 if(operation==="GPS_STATUS")return pendingWrite&&pendingWrite.operation==="GPS_CLOCK"?{requestId:pendingWrite.requestId,type:pendingWrite.type}:{requestId:requestId(),type:clockType};
 if(operation==="HR_PENDING")return {};
 if(operation==="HR_REVIEW"||operation==="HR_STATUS"){
  const id=$("hrRequestId").value.trim();
  if(!/^[A-Za-z0-9_-]{12,80}$/.test(id))
   throw Error("人資請填入原申請編號");
  return operation==="HR_STATUS"?{requestId:id}:{requestId:id,decision:this.decision};
 }
 throw Error("不支援的操作");
}
function localToday(){
 return new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Taipei"}).format(new Date());
}
function obtainGPS(){
 return new Promise((resolve,reject)=>{
  if(!navigator.geolocation){reject(Error("此裝置不支援定位"));return;}
  navigator.geolocation.getCurrentPosition(loc=>resolve({lat:loc.coords.latitude,
   lng:loc.coords.longitude,accuracy:loc.coords.accuracy,capturedAt:Date.now()}),
   ()=>reject(Error("無法取得定位，尚未送出打卡；請檢查 LINE 定位權限與訊號。")),
   {enableHighAccuracy:true,timeout:15000,maximumAge:0});
 });
}
function renderClocks(result){
 const target=$("clockHistory");target.textContent="";
 if(!result||!/^\d{4}-(0[1-9]|1[0-2])$/.test(result.month)||!Array.isArray(result.days)){
  target.textContent="打卡紀錄回覆格式錯誤，請重新查詢。";return;
 }
 const days=result.days.filter(day=>day&&typeof day.date==="string"&&
  day.date.startsWith(result.month+"-")&&(day.clockIn||day.clockOut||day.segments?.length))
  .sort((a,b)=>a.date.localeCompare(b.date));
 if(!days.length){
  const tr=document.createElement("tr"),td=document.createElement("td");
  td.setAttribute("colspan","3");td.textContent="本月尚無正常打卡紀錄。";
  tr.appendChild(td);target.appendChild(tr);return;
 }
 for(const day of days){
  const date=day.date;
  const tr=document.createElement("tr");
  for(const value of [date,day.clockIn||"",day.clockOut||""]){
   const td=document.createElement("td");td.textContent=String(value);tr.appendChild(td);
  }
  const segments=day.segments;
  if(Array.isArray(segments)&&(segments.length>1||segments.some(part=>!part.start||!part.end))){
   const details=document.createElement("details"),summary=document.createElement("summary");
   summary.textContent="出勤時段";
   details.appendChild(summary);
   segments.forEach((part,i)=>{
    const line=document.createElement("div");
    line.textContent="第 "+(i+1)+" 段："+(part.start||"—")+"～"+(part.end||"—");
    details.appendChild(line);
   });
   tr.cells[0].appendChild(details);
  }
  target.appendChild(tr);
 }
}
function renderHistory(operation,result){
 const target=operation==="MY_MISSING"?$("missingHistory"):$("leaveHistory");
 target.textContent="";
 if(!result||!Array.isArray(result.requests)){
  target.textContent="回覆格式不正確，尚無法顯示紀錄。";return;
 }
 if(!result.requests.length){target.textContent="此月份沒有紀錄。";return;}
 const missing=operation==="MY_MISSING";
 const table=document.createElement("table");
 const head=document.createElement("tr");
 const titles=missing?["補卡日期","上班／下班","申請時間","送件日期","狀態","申請編號"]:
    ["開始日期","結束日期","假別","時段","請假原因","送件日期","狀態","申請編號"];
 for(const title of titles){
  const cell=document.createElement("th");cell.textContent=title;head.appendChild(cell);
 }
 table.appendChild(head);
 const states={PENDING:"待審核",APPROVED:"已核准",REJECTED:"已退回",VOIDED:"作廢"};
 for(const row of result.requests){
  // A mixed-kind response must never show another workflow in this table.
  if(row.kind!==(missing?"MISSING":"LEAVE"))continue;
  const tr=document.createElement("tr");
  const values=missing?[row.date,row.type,row.time,row.submittedAt||"—",(row.sourceLabel?row.sourceLabel+"／":"")+(row.legacyStatusLabel||states[row.status]||row.status),row.requestId]:
   [row.startDate,row.endDate,row.leaveType,row.legacyUnitLabel?row.legacyUnitLabel:row.unit==="HOURS"?
    (row.fromTime||"")+"～"+(row.toTime||""):"全天",row.reason||"",row.submittedAt||"—",states[row.status]||row.status,row.requestId];
  for(const [index,value] of values.entries()){
   const td=document.createElement("td");td.textContent=String(value||"");
   td.setAttribute("data-label",titles[index]);tr.appendChild(td);
  }
  table.appendChild(tr);
 }
 target.appendChild(table);
}
function post(url,op,idToken,args){
 return new Promise((resolve,reject)=>{
  let n;
  try{n=freshHex(20)}catch(e){reject(e);return}
  const iframe=document.createElement("iframe");
  iframe.name="v2qa_"+n;iframe.style.display="none";
  iframe.setAttribute("aria-hidden","true");
  const form=document.createElement("form");
  form.method="POST";form.action=url;form.target=iframe.name;
  form.acceptCharset="UTF-8";form.style.display="none";
  const params={nonce:n,operation:op,payload:JSON.stringify({idToken,args}),candidateRoute:"staff-v1"};
  for(const [key,value] of Object.entries(params)){
   const field=document.createElement("input");
   field.type="hidden";field.name=key;field.value=value;form.appendChild(field);
  }
  let finished=false,timeout=null;
  const done=(error,data)=>{
   if(finished)return;
   finished=true;clearTimeout(timeout);
   window.removeEventListener("message",receive);
   form.remove();iframe.remove();
   if(error)reject(error);else resolve(data);
  };
  function receive(event){
   if(!googleOrigin(event.origin)||!event.data||typeof event.data!=="object")return;
   const value=event.data;
   if(value.bridge!==BRIDGE||value.nonce!==n)return;
   done(null,value);
  }
  window.addEventListener("message",receive);
  document.body.appendChild(iframe);document.body.appendChild(form);
  timeout=setTimeout(()=>done(Error("45 秒內未收到有效回覆；保留原申請編號")),45000);
  try{form.submit()}catch(e){done(e)}
 });
}

let staffShiftPolicy=null;
async function loadStaffShiftPolicy(){
 staffShiftPolicy=null;applyStaffClockButtons();
 const reply=await post(validatedEndpoint($("endpoint").value),"CLOCK_POLICY",verifiedToken(),{});
 const p=reply&&reply.ok&&reply.result;
 if(!p||p.ok!==true||p.readOnly!==true||typeof p.choiceRequired!=="boolean"||!/^\d{4}-\d{2}-\d{2}$/.test(p.date)||JSON.stringify(p.shifts)!==JSON.stringify(p.choiceRequired?["STANDARD","EARLY"]:["STANDARD"]))throw Error("班別規則尚未確認，請稍後重新登入；尚未送出打卡。");
 if(!Array.isArray(p.allowedClockTypes)||p.allowedClockTypes.some(type=>!punchButtons.some(([,kind])=>kind===type)))throw Error("暫時無法確認今日打卡順序，請重新整理當月紀錄。");
 staffShiftPolicy=p;applyStaffClockButtons();$("staffShiftBox").hidden=!p.choiceRequired||p.clockInRecorded||!p.allowedClockTypes.length;
 $("staffShift").disabled=unknownWrite;
 $("staffShiftSaved").textContent=p.choiceRequired&&p.clockInRecorded?"今日班別："+({EARLY:"早班 07:30～16:30",STANDARD:"正常班 08:30～17:30"}[p.todayShift]||"待核對，請聯絡人資"):"";
 return p;
}
async function staffShiftArgs(type){
 const p=staffShiftPolicy&&staffShiftPolicy.date===localToday()?staffShiftPolicy:await loadStaffShiftPolicy();
 if(!p.allowedClockTypes.includes(type))throw Error("此操作目前不可用，請依今日打卡順序操作。");
 if(!p.choiceRequired)return {};
 if(type!=="上班"&&!(type==="下班"&&p.hasClockInRequest&&!p.clockInRecorded)){
  if(!["EARLY","STANDARD"].includes(p.todayShift))throw Error("上班班別尚未確認，請聯絡人資；尚未送出下班打卡。");
  return {};
 }
 if(!["EARLY","STANDARD"].includes($("staffShift").value))throw Error("請先選擇主管通知的今日班別，再打卡。");
 return {shiftCode:$("staffShift").value};
}

async function execute(op,{write=false,decision=null,missingAfter=undefined}={}){
 if(busy)return;
 let writeStarted=false,reconcileClock=false,reconcileApplication=false;
 const clockTiming=op==="GPS_CLOCK"?{started:performance.now(),gpsMs:0,submitMs:0}:null;
 try{
  if(!loggedIn||!liff.isLoggedIn())throw Error("請先登入 LINE");
  if(!$("confirmed").checked)throw Error("請確認使用員工服務 測試部署");
  if(write&&!$("writeConsent").checked)
   throw Error("請確認 系統寫入狀態");
  if(write&&unknownWrite)throw Error("前一筆寫入結果不明，先用原單號查詢，不能再送出");
  if(write&&formConfig[op]&&confirmedForms[op])
   throw Error("這筆申請已送出，請查看紀錄；另填一筆請按「新增申請」。");
  if(op==="LEAVE_PREVIEW"||formConfig[op]){
   const draft=op==="LEAVE_PREVIEW"?"LEAVE_REQUEST":op;
   if(!$("requestId").value.trim()||Object.values(confirmedForms).includes($("requestId").value.trim())||
      (draftOperation!==draft&&draftOperation!=="MANUAL")){
    const id="V2_"+freshHex(16);$("requestId").value=id;preserveId(id);
   }
   draftOperation=draft;
  }
  const endpoint=validatedEndpoint($("endpoint").value);
  const token=verifiedToken();
  let args=op==="HR_REVIEW"?{
   requestId:$("hrRequestId").value.trim(),decision
  }:op==="GPS_CLOCK"?{requestId:requestId(),type:clockType}:requestBody(op);
  if(op==="GPS_CLOCK"){
   args={...args,...await staffShiftArgs(clockType)};
   if(missingAfter!==undefined)args.missingAfter=missingAfter;
   busy=true;document.querySelectorAll("button").forEach(b=>{b.disabled=true});
   status("正在取得新的 GPS 定位，尚未送出打卡…","busy","打卡中…");
   const gpsStarted=performance.now();
   args={...args,...await obtainGPS()};
   clockTiming.gpsMs=performance.now()-gpsStarted;
  }
  if(op==="HR_REVIEW"&&!/^[A-Za-z0-9_-]{12,80}$/.test(args.requestId))
   throw Error("缺少人資審核原單號");
  if(write){
   rememberWrite({operation:op,requestId:args.requestId,...(op==="GPS_CLOCK"?{type:args.type,...(args.shiftCode?{shiftCode:args.shiftCode}:{})}:{})});
   writeStarted=true;
  }
  busy=true;
  document.querySelectorAll("button").forEach(b=>{if(b.id!=="login")b.disabled=true});
  status("操作執行中；請勿重複點擊。\n原申請編號："+(args.requestId||"無"),"busy",op==="GPS_CLOCK"?"打卡中…":["LEAVE_REQUEST","MISSING_REQUEST"].includes(op)?"申請上傳中…":op==="GPS_STATUS"?"正在確認，請勿重複按…":"查詢中…");
  const submitStarted=performance.now();
  const response=await post(endpoint,op,token,args);
  if(clockTiming)clockTiming.submitMs=performance.now()-submitStarted;
  if(response.ok!==true){
   if(response.code==="AUTH"){
    loggedIn=false;$("identity").textContent="LINE 驗證未通過，請重新登入後再查詢。";
    $("login").textContent="重新登入 LINE";
   }
   if(write&&(response.code==="UNKNOWN"||response.persisted===null))
    unknownWrite=true;
   else if(write&&response.persisted===false)rememberWrite(null);
   if(response.reason==='DUPLICATE_APPLICATION'&&formConfig[op]&&response.existingRequest){
    const existing=response.existingRequest;confirmForm(op,existing.requestId);rememberWrite(null);writeStarted=false;
    const state={PENDING:'待審核',APPROVED:'已核准'}[existing.status]||'已送出';
    $(formConfig[op][1]).textContent='已有相同日期與時段的申請（'+state+'）。本次未新增，填寫資料已清空；請到下方查詢區查看。';
    status('已有相同日期與時段的申請（'+state+'），這次沒有重複送件。請查看紀錄。','success');return response;
   }
   const messages={ALREADY_CLOCKED:"今天已有同類型的正常打卡，請查看當月紀錄。",
    OUT_OF_RANGE:"目前定位超出打卡地點 50 公尺範圍，本次未寫入。",
    GPS_ACCURACY:"定位精度不足，本次未寫入，請確認精確位置與定位訊號。",
    GPS_EXPIRED:"定位已過期，本次未寫入，請重新取得定位。",
    GPS_INVALID:"定位資料無效，本次未寫入。",
    NOT_FOUND:"尚未查到原申請，不能因此判定先前寫入失敗；請保留原編號。",
    REQUEST_ID_CONFLICT:"此申請編號與原資料不一致，請保留編號交由管理者核對。",
    NON_WORKDAY_IN_RANGE:"申請範圍包含非工作日，請依工作日分開申請。",
    CALENDAR_OR_EVENT_REVIEW_REQUIRED:"該日期的行事曆或停班事件仍須人資核對，暫不能送件。",
    LEAVE_HOURS_INVALID:"指定時數只能申請單日，且結束時間須晚於開始時間。",
    LEAVE_DATES_INVALID:"請檢查開始與結束日期，結束日期不可早於開始日期。"};
   status(staffReplyMessage(response,op)+"\n處理代碼："+String(response.code||"UNKNOWN")+(response.reason?"／"+String(response.reason):"")+
    "\n"+(response.persisted===null?"結果不明，請保留原編號查詢。":
      messages[response.reason]||(response.code==="DISABLED"?"目前尚未開放寫入，本次未寫入。":"本次未確認成功。"))+
    "\n原申請編號："+(args.requestId||"無"),response.persisted===null?"unknown":"error");
   return;
  }
  if(op==="HR_PENDING")renderStaffQueue(response.result);
  if(op==="MY_LEAVES"||op==="MY_MISSING")renderHistory(op,response.result);
  if(op==="MY_CLOCKS")renderClocks(response.result);
  if(op==="GPS_CLOCK"||op==="GPS_STATUS"){
   // A confirmed write must not wait for a second network request to display success.
   const saved=response.result&&response.result.request;
   if(saved&&saved.date===localToday()&&staffShiftPolicy&&staffShiftPolicy.date===saved.date&&["STANDARD","EARLY"].includes(saved.shiftCode)){
    if(op==="GPS_CLOCK"&&!response.result.duplicate){
     const allowedClockTypes=saved.type==="下班"?[]:saved.type==="中途離開"?["返回"]:["中途離開","下班"];
     staffShiftPolicy={...staffShiftPolicy,todayShift:saved.shiftCode,clockInRecorded:staffShiftPolicy.clockInRecorded||saved.type==="上班",hasClockInRequest:false,allowedClockTypes};
    }else staffShiftPolicy=null;
    $("staffShiftBox").hidden=true;
    $("staffShiftSaved").textContent=staffShiftPolicy?.choiceRequired?"今日班別："+({EARLY:"早班 07:30～16:30",STANDARD:"正常班 08:30～17:30"}[saved.shiftCode]):"";
   }else staffShiftPolicy=null;
  }
  const found=response.result&&response.result.request;
  if(op==="HR_STATUS"&&found&&!reviewEntry)reviewEntry={requestId:found.requestId,decision:"REVIEW"};
  if(op==="HR_STATUS"&&reviewEntry&&found&&found.requestId===reviewEntry.requestId){
   reviewLoaded=found.status==="PENDING"&&!unknownWrite;
   const labels={PENDING:"待審核",APPROVED:"核准",REJECTED:"駁回",VOIDED:"作廢"};
   const detail=found.kind==="LEAVE"?"請假日期："+found.startDate+"～"+found.endDate+
    "\n假別："+found.leaveType+"\n時段："+(found.legacyUnitLabel||(found.unit==="DAY"?"全天":found.fromTime+"～"+found.toTime)):
    "補卡日期："+found.date+"\n類型："+found.type+"\n申請補登時間："+found.time;
   $("reviewHint").textContent=detail+"\n狀態："+(labels[found.status]||"待核對")+"\n原單："+found.requestId+(found.status==="VOIDED"?"\n作廢原因："+found.voidReason+"\n保留單："+found.retainedRequestId:"")+
    (reviewLoaded?"\n已查得原單，請核對日期與內容後再選核准／駁回。":found.status==="PENDING"?
     "\n上次審核結果仍不明，請保留原單編號交由管理者核對，不要重送。":"\n此單已處理，請查看目前狀態，不要重複審核。");
  }
  if(op==="HR_REVIEW"&&reviewEntry&&found&&found.requestId===reviewEntry.requestId)reviewLoaded=false;
  if(pendingWrite&&found&&found.requestId===pendingWrite.requestId&&
     ((write&&op===pendingWrite.operation)||
      (op==="LEAVE_STATUS"&&pendingWrite.operation==="LEAVE_REQUEST")||
      (op==="MISSING_STATUS"&&pendingWrite.operation==="MISSING_REQUEST")||
      (op==="GPS_STATUS"&&pendingWrite.operation==="GPS_CLOCK")||
      (op==="HR_STATUS"&&pendingWrite.operation==="HR_REVIEW"&&["APPROVED","REJECTED"].includes(found.status))))
  {
   if(pendingWrite.shiftCode&&found.shiftCode!==pendingWrite.shiftCode)throw Error("原打卡班別尚未核對，請保留原筆，不要重送。");
   confirmForm(pendingWrite.operation,found.requestId);rememberWrite(null);writeStarted=false;
  }
  const summaries={MY_CLOCKS:"當月正常打卡紀錄已更新。",MY_LEAVES:"當月請假紀錄已更新。",
   MY_MISSING:"當月補打卡紀錄已更新。",LEAVE_REQUEST:"請假申請已送出。",MISSING_REQUEST:"補打卡申請已送出。",
   GPS_CLOCK:"打卡成功。",GPS_STATUS:"原筆打卡已確認成功。",LEAVE_PREVIEW:"請假日期檢查完成。"};
  if(op==="LEAVE_REQUEST"||op==="MISSING_REQUEST"){
   const request=response.result&&response.result.request;
   if(request&&/^\d{4}-\d{2}-\d{2}$/.test(String(request.startDate||request.date||""))){
    const date=op==="LEAVE_REQUEST"?request.startDate:request.date;
    submittedMonth={operation:op==="LEAVE_REQUEST"?"MY_LEAVES":"MY_MISSING",month:date.slice(0,7)};
    $("viewSubmittedMonth").hidden=false;
    $("viewSubmittedMonth").textContent="查看 "+submittedMonth.month+" 紀錄";
    $(formConfig[op][1]).textContent='已送出，填寫資料已清空。請到下方查詢區重新整理紀錄，查看內容與狀態。';
    summaries[op]+="日期："+date+(request.endDate&&request.endDate!==date?"～"+request.endDate:"")+"。可在下方選擇月份，按「重新整理當月紀錄」。";
   }
  }
  if(op==="MY_LEAVES"||op==="MY_MISSING")summaries[op]=response.result.month+" 紀錄已更新。";
  if((write&&found)||["MY_CLOCKS","MY_LEAVES","MY_MISSING"].includes(op))collapseStaffRecords(op);
  let success=summaries[op]||"查詢完成。";if((op==="GPS_CLOCK"||op==="GPS_STATUS")&&found)success=(found.type==="返回"?"中途返回":found.type)+"打卡成功："+found.time;if(["LEAVE_REQUEST","MISSING_REQUEST","HR_REVIEW"].includes(op)&&response.result.notification!=="ACCEPTED")success+=" 資料已保存，LINE通知尚未確認，請以紀錄狀態為準。";if(clockTiming&&found){const totalSeconds=(performance.now()-clockTiming.started)/1000;success+="（本次耗時 "+totalSeconds.toFixed(1)+" 秒）";if(totalSeconds>=10)success+="\n定位 "+(clockTiming.gpsMs/1000).toFixed(1)+" 秒；送出與回覆 "+(clockTiming.submitMs/1000).toFixed(1)+" 秒。";}status(success,"success",["GPS_CLOCK","GPS_STATUS"].includes(op)?"打卡成功":["LEAVE_REQUEST","MISSING_REQUEST"].includes(op)?success:null);
  return response;
 }catch(e){
  if(writeStarted)unknownWrite=true;
  reconcileClock=writeStarted&&op==="GPS_CLOCK"&&String(e&&e.message||e).startsWith("45 秒");
  reconcileApplication=writeStarted&&['LEAVE_REQUEST','MISSING_REQUEST'].includes(op)&&String(e&&e.message||e).startsWith('45 秒');
  status("⚠️ "+String(e&&e.message||e)+
   (writeStarted?"\n寫入結果未確認：保留原單號，先查詢，不要再次送出。":""),writeStarted?"unknown":"error",writeStarted?"正在確認，請勿重複按…":null);
 }finally{
  busy=false;
  document.querySelectorAll("button").forEach(b=>{b.disabled=b.dataset&&b.dataset.unavailable==="true"});
  applyStaffClockButtons();
  if(reconcileApplication&&pendingWrite&&pendingWrite.operation===op){
   status('尚未收到送件回覆，正在確認原筆是否已保存；請勿重複送件。','busy');
   await execute(op==='LEAVE_REQUEST'?'LEAVE_STATUS':'MISSING_STATUS');
   if(pendingWrite)status('送件結果仍待確認，請稍後重新整理紀錄；先不要再送一次。','unknown');
  }
  if(reconcileClock&&pendingWrite&&pendingWrite.operation==="GPS_CLOCK"){
   // Read the same original once. Never replay GPS_CLOCK or load monthly history.
   status("尚未收到打卡回覆，正在自動確認原筆結果；請勿再按上班或下班。","busy","正在確認，請勿重複按…");
   await execute("GPS_STATUS");
   if(pendingWrite&&pendingWrite.operation==="GPS_CLOCK")status("原筆結果仍待確認，請稍後按「重新整理當月紀錄」；不要重打。","unknown","尚未確認，請稍後查詢紀錄，勿重複打卡。");
  }
 }
}
async function refreshStaffClocks(){
 const previous=pendingWrite&&pendingWrite.operation==="GPS_CLOCK"?{...pendingWrite}:null;
 let confirmed=null;
 if(previous){
  const check=await execute("GPS_STATUS");
  const found=check&&check.ok===true&&check.result&&check.result.request;
  if(found&&found.requestId===previous.requestId)confirmed=found;
 }
 const history=await execute("MY_CLOCKS");
 if(history?.ok)await loadStaffShiftPolicy();
 if(previous){
  if(confirmed&&!pendingWrite){
   status("已確認剛才"+confirmed.type+"打卡成功："+confirmed.time+
    (history&&history.ok===true?"，當月紀錄已更新。":"；當月紀錄暫未更新，請稍後重新整理，不要重打。"),"success");
  }else{
   status("剛才的打卡結果仍未確認，請稍後重新整理當月紀錄，暫時不要再打一次。","unknown");
  }
 }
 return history;
}
async function refreshStaffApplications(operation){
 const kind=operation==="MY_LEAVES"?"LEAVE_REQUEST":"MISSING_REQUEST";
 const label=kind==="LEAVE_REQUEST"?"請假":"補打卡";
 const previous=pendingWrite&&pendingWrite.operation===kind?{...pendingWrite}:null;
 let confirmed=null;
 if(previous){
  const check=await execute(kind==="LEAVE_REQUEST"?"LEAVE_STATUS":"MISSING_STATUS");
  const found=check&&check.ok===true&&check.result&&check.result.request;
  if(found&&found.requestId===previous.requestId)confirmed=found;
 }
 const history=await execute(operation);
 if(previous){
  if(confirmed&&!pendingWrite)status("已確認剛才的"+label+"申請已送出"+
   (history&&history.ok===true?"，所選月份紀錄已更新。":"；月份紀錄暫未更新，請稍後重新整理，不要重送。"),"success");
  else status("剛才的"+label+"申請結果仍未確認，請稍後重新整理月份紀錄，暫時不要重送。","unknown");
 }
 return history;
}
function resetStaffApplication(op,id){
 if(!["LEAVE_REQUEST","MISSING_REQUEST"].includes(op)||!/^[A-Za-z0-9_-]{12,80}$/.test(String(id||"")))return;
 delete confirmedForms[op];
 try{sessionStorage.setItem("yc_staff_v2_confirmed_forms",JSON.stringify(confirmedForms));}catch(_){}
 const [button,receipt,fields]=formConfig[op];
 $(fields).hidden=false;
 for(const field of (op==='LEAVE_REQUEST'?['start','end','leaveType','unit','fromTime','toTime','reason']:['missingDate','missingTime','missingType','missingReason']))$(field).disabled=false;
 $(button).setAttribute("data-confirmed","false");$(button).setAttribute("data-unavailable","false");
 $(button).textContent=op==="LEAVE_REQUEST"?"送出請假申請":"送出補打卡申請";
 $(receipt).textContent="";
 $(op==='LEAVE_REQUEST'?'newLeave':'newMissing').hidden=true;
 const date=localToday();
 if(op==="LEAVE_REQUEST"){
  $("leaveType").selectedIndex=0;$("start").value=date;$("end").value=date;
  $("unit").value="DAY";$("fromTime").value="09:00";$("toTime").value="11:00";
  $("reason").value="";updateLeaveUnit();updateLeaveTimingHint();
 }else{
  $("missingDate").value=date;$("missingTime").value="08:30";
  $("missingType").selectedIndex=0;$("missingReason").value="";
 }
 $("requestId").value="";preserveId("");draftOperation=null;
}
function selectStaffPage(){
 const params=new URL(window.location.href).searchParams;
 const review=params.get("review")==="1"||params.has("qaReviewId");
 const target={clock:"Clock",leave:"Leave",miss:"Missing",missing:"Missing",query:"Hr",hr:"Hr"}[params.get("page")||"clock"]||"Clock";
 for(const name of pages)$("page"+name).hidden=review||name!==target;
 const label=review?"主管審核":{Clock:"上下班打卡",Leave:"請假",Missing:"補打卡",Hr:"人資查詢"}[target];
 document.title="YC/YT員工系統｜"+label;
 document.querySelector(".loginPanel h1").textContent="YC/YT員工系統｜"+label;
}
function prepareStaffRecords(){
 for(const id of ["clockHistoryTable","leaveHistory","missingHistory"])$(id).hidden=true;
}
function collapseStaffRecords(operation){
 const id={GPS_CLOCK:"clockHistoryTable",LEAVE_REQUEST:"leaveHistory",MISSING_REQUEST:"missingHistory",MY_CLOCKS:"clockHistoryTable",MY_LEAVES:"leaveHistory",MY_MISSING:"missingHistory"}[operation];
 if(id)$(id).hidden=!operation.startsWith("MY_");
}
async function init(){
 try{
  if(!/^2009482137-[A-Za-z0-9]+$/.test(LIFF_ID)||LIFF_ID==="2009482137-QgqJEHgA")
   throw Error("員工服務 LIFF 尚未設定；不可使用原 GPS LIFF");
  if(typeof liff==="undefined")throw Error("LINE SDK 尚未載入");
  await liff.init({liffId:LIFF_ID});
  selectStaffPage();
  loggedIn=liff.isLoggedIn()&&!!liff.getIDToken();
  if(loggedIn)status(unknownWrite?"上次送出結果未確認，請按重新整理當月紀錄核對，暫勿重送。":"LINE 登入已確認，請依打卡區提示操作。",unknownWrite?"unknown":"success");
  $("identity").textContent=loggedIn?"已登入 LINE 帳號；仍需伺服器核對 員工綁定":
   "請按登入，完成 LINE 登入";
  prepareReviewEntry();
  if(loggedIn && !hrPanel.hidden) hrPrepare();
  if(loggedIn&&!$("pageClock").hidden)await loadStaffShiftPolicy();
  if(new URL(window.location.href).searchParams.get("review")==="1"){$("reviewPanel").open=true;$("hrPending").hidden=false;if(loggedIn)await execute("HR_PENDING");}else if(!reviewEntry){const pageArg=new URL(window.location.href).searchParams.get("page")||"clock";const target={clock:"Clock",leave:"Leave",miss:"Missing",missing:"Missing",query:"Hr",hr:"Hr"}[pageArg]||"Clock";for(const name of pages){$("page"+name).hidden=name!==target;$("nav"+name).setAttribute("aria-pressed",String(name===target));}}
 }catch(e){staffShiftPolicy=null;$("identity").textContent=String(e.message||e);status(String(e.message||e),"error")}
 finally{applyStaffClockButtons();}
}
onAction("login",async()=>{
 if(typeof liff!=="undefined"&&(!loggedIn||!liff.isLoggedIn())){
  if(typeof liff.isInClient==="function"&&liff.isInClient()){
   status("請關閉此視窗，再從 LINE 開啟 員工入口以重新登入；尚未自動重送任何申請。");return;
  }
  if(liff.isLoggedIn()&&typeof liff.logout==="function")liff.logout();
  status("正在開啟 LINE 登入，請完成登入確認。","busy");liff.login({redirectUri:window.location.href});return;
 }
 await init();
 status(loggedIn?"LINE 登入已確認。":$("identity").textContent,loggedIn?"success":"error");
});
onAction("newId",()=>{
 if(unknownWrite){status("上次寫入結果不明，先用原單號查詢；暫不能換新編號");return}
 try{const id="V2_"+freshHex(16);$("requestId").value=id;preserveId(id);
  draftOperation="MANUAL";
  status("已建立新申請編號："+id+"\n不會自動送出");}
 catch(e){status(e.message)}
});
onAction("myClocks",refreshStaffClocks);
onAction("myMissing",()=>refreshStaffApplications("MY_MISSING"));
const binds=[


 ["submitLeave","LEAVE_REQUEST",true],
 ["submitMissing","MISSING_REQUEST",true],

 ["myLeaves","MY_LEAVES",false],



 ["hrPending","HR_PENDING",false],
 ["hrStatus","HR_STATUS",false]
];
for(const [id,op,write] of binds)onAction(id,()=>execute(op,{write}));
for(const [id,op] of [["newLeave","LEAVE_REQUEST"],["newMissing","MISSING_REQUEST"]]){
 onAction(id,()=>{if(unknownWrite)throw Error("前一筆結果未確認，請先查詢原筆結果。");resetStaffApplication(op,confirmedForms[op]||'V2_'+freshHex(16));status("","info");});
}
onAction("hrApprove",()=>reviewFromButton("APPROVE"));
onAction("hrReject",()=>reviewFromButton("REJECT"));
onAction("currentLeaves",()=>{
 return refreshStaffApplications("MY_LEAVES");
});
onAction("viewSubmittedMonth",async()=>{
 if(!submittedMonth)return;
 const leave=submittedMonth.operation==="MY_LEAVES";
 for(const name of pages){$("page"+name).hidden=name!==(leave?"Leave":"Missing");
  $("nav"+name).setAttribute("aria-pressed",String(name===(leave?"Leave":"Missing")));}
 $(leave?"month":"missingMonth").value=submittedMonth.month;
 await refreshStaffApplications(submittedMonth.operation);
});
function punchClock(type,missingAfter){
 if(busy||unknownWrite){status("請先核對上一筆操作結果，不要再次送出。");return;}
 missingClockConfirmation=null;
 $("confirmMissingClock").hidden=true;
 try{clockType=type;const id="V2_GPS_"+freshHex(16);$("requestId").value=id;preserveId(id);}
 catch(e){status(e.message);return;}
 return execute("GPS_CLOCK",{write:true,missingAfter});
}
for(const [id,type] of punchButtons){
 onAction(id,()=>punchClock(type),()=>staffPunchBlockReason(type));
}
onAction("confirmMissingClock",()=>{status('請先打中途返回；若誤按或漏打，請聯絡管理者更正。','error');});
if(unknownWrite)document.querySelectorAll("button").forEach(b=>{if(writeButtons.has(b.id))b.disabled=true;});
updateLeaveTimingHint();
prepareStaffRecords();
selectStaffPage();
applyStaffClockButtons();
init();
})();

