var V2StaffClock=(function(){var module={exports:{}};
// ISOLATED SHIFT CANDIDATE: not deployed, no real LINE or Google calls.
"use strict";
// Candidate normal-clock service. No public route, GPS hardware or real storage.
const tables=V2StaffTables,access=V2StaffAccess;
const OPS=['GPS_CLOCK','GPS_STATUS','MY_CLOCKS','CLOCK_POLICY'],TYPES=['上班','下班','中途離開','返回'],REQ=/^[A-Za-z0-9_-]{12,80}$/;
const error=code=>({ok:false,code});
const summary=r=>({requestId:r.requestId,kind:'CLOCK',date:r.date,time:r.time,type:r.type,source:r.source,shiftCode:r.shiftCode||null,segment:r.segment||1});
function create({verifyLine,loadTables,normalStore,clock,flags={},shiftEligibleIds=[]}){
 if(!Array.isArray(shiftEligibleIds)||new Set(shiftEligibleIds).size!==shiftEligibleIds.length||shiftEligibleIds.some(x=>typeof x!=='string'||!x))throw Error('SHIFT_CONFIG_INVALID');
 const eligibleIds=new Set(shiftEligibleIds);
  function handle({operation,args={},credential}={}){
  if(!OPS.includes(operation))return error('OPERATION_DENIED');
  if(flags[operation]!==true)return error('FEATURE_DISABLED');
  const allowed=operation==='MY_CLOCKS'?['month']:operation==='CLOCK_POLICY'?[]:operation==='GPS_STATUS'?['requestId','type']:['requestId','type','lat','lng','accuracy','capturedAt','shiftCode','missingAfter','expectedDate'];
  if(!args||typeof args!=='object'||Array.isArray(args)||Object.keys(args).some(k=>!allowed.includes(k)))return error('INVALID_FORM_FIELDS');
  if(!['MY_CLOCKS','CLOCK_POLICY'].includes(operation)&&(!REQ.test(args.requestId||'')||!TYPES.includes(args.type)))return error('CLOCK_INPUT_INVALID');
  let identity;
  try{identity=verifyLine(credential);if(!identity||identity.source!=='VERIFIED_LINE_ID_TOKEN'||!/^U[0-9a-f]{32}$/i.test(identity.sub||''))throw Error('AUTH');}
  catch(_){return error('AUTH_REQUIRED');}
  try{return normalStore[operation==='GPS_CLOCK'?'transaction':'read']( tx=>{
   const data=loadTables(),policy=access.compile(data.bindings),employee=policy.staff(identity.sub);
   if(!employee)return error('AUTH_REQUIRED');
   const now=clock.now();
   if(!now||!Number.isFinite(now.epochMs)||!/^\d{4}-\d{2}-\d{2}$/.test(now.date)||!/^\d{2}:\d{2}:\d{2}$/.test(now.time)||!now.utc)throw Error('CLOCK_CONFIG_INVALID');
   const queryMonth=operation==='MY_CLOCKS'?(args.month===undefined?now.date.slice(0,7):args.month):null;
   if(operation==='MY_CLOCKS'){
    if(typeof queryMonth!=='string'||!/^\d{4}-(0[1-9]|1[0-2])$/.test(queryMonth))return error('MONTH_INVALID');
    if(!V2StaffCore.months(now.date).includes(queryMonth))return error('MONTH_OUT_OF_RANGE');
   }
   const displayed=tx.list(employee),rows=operation==='MY_CLOCKS'?displayed:(tx.sequenceList?tx.sequenceList(employee,displayed):displayed);
   if(rows.some(r=>r.kind!=='CLOCK'||!['GPS','LINE','ADMIN','NFC'].includes(r.source)||(r.source==='NFC'&&!NfcRecordEvidence.valid(r))||!TYPES.includes(r.type)))throw Error('NORMAL_LEDGER_INVALID');
   const mine=rows.filter(r=>r.employeeId===employee.employeeId&&staffCompanyCompatible_(employee,r));
   const eligible=eligibleIds.has(employee.employeeId);
   const today=mine.filter(r=>r.date===now.date).sort((a,b)=>a.time.localeCompare(b.time));
   const last=today[today.length-1],ins=today.filter(r=>r.type==='上班');
   const outside=last&&last.type==='中途離開';
   if(ins.length>1)throw Error('NORMAL_DUPLICATE');
   if(operation==='CLOCK_POLICY'){
    const hasClockInRequest=!ins.length&&(!last||last.type!=='下班')&&!!tx.hasClockInRequest?.(employee,now.date);
    const allowedClockTypes=last&&last.type==='下班'?[]:!ins.length?
      (last?(hasClockInRequest?['下班']:[]):hasClockInRequest?['上班','下班']:['上班']):outside?['返回']:['中途離開','下班'];
    return {ok:true,readOnly:true,date:now.date,choiceRequired:eligible,
      shifts:eligible?['STANDARD','EARLY']:['STANDARD'],todayShift:ins.length?ins[0].shiftCode||null:null,
      clockInRecorded:ins.length===1,hasClockInRequest,allowedClockTypes};
   }
   if(operation==='MY_CLOCKS'){
    const month=queryMonth,days=new Map();
    for(const row of mine.filter(r=>r.date.slice(0,7)===month).sort((a,b)=>a.time.localeCompare(b.time))){
     const day=days.get(row.date)||{date:row.date,clockIn:'',clockOut:'',segments:[]};
     const i=(row.segment||1)-1;
     const segment=day.segments[i]||{start:'',end:''};
     if(row.type==='上班'||row.type==='返回')segment.start=segment.start||row.time;
     else segment.end=row.time;
     day.segments[i]=segment;
     if(row.type==='上班')day.clockIn=day.clockIn||row.time;
     if(row.type==='下班')day.clockOut=row.time;
     days.set(row.date,day);
    }
    return {ok:true,readOnly:true,month,days:[...days.values()].sort((a,b)=>a.date.localeCompare(b.date))};
   }
   const originals=rows.filter(r=>r.requestId===args.requestId);
   if(originals.length>1)throw Error('NORMAL_DUPLICATE');
   if(originals.length){
    const original=originals[0];
    if(original.employeeId!==employee.employeeId||!staffCompanyCompatible_(employee,original))return error(operation==='GPS_STATUS'?'NOT_FOUND':'REQUEST_ID_CONFLICT');
    if(original.type!==args.type)return error('REQUEST_ID_CONFLICT');
    if(args.shiftCode!==undefined&&args.shiftCode!==(original.shiftCode||'STANDARD'))return error('REQUEST_ID_CONFLICT');
    return {ok:true,readOnly:operation==='GPS_STATUS',duplicate:true,request:summary(original)};
   }
   if(operation==='GPS_STATUS')return error('NOT_FOUND');
   // Old clients remain compatible; new clients bind a fresh GPS operation to its verified policy day.
   // Resolve an already saved original above before applying any new-write date guard.
   if(args.expectedDate!==undefined){
    if(typeof args.expectedDate!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(args.expectedDate)||!Number.isFinite(Date.parse(args.expectedDate+'T00:00:00Z'))||new Date(args.expectedDate+'T00:00:00Z').toISOString().slice(0,10)!==args.expectedDate)return error('CLOCK_INPUT_INVALID');
    if(args.expectedDate!==now.date)return error('CLOCK_DAY_CHANGED');
   }
   if(!Number.isFinite(args.capturedAt)||args.capturedAt<now.epochMs-120000||args.capturedAt>now.epochMs+15000)return error('GPS_EXPIRED');
   if(typeof args.lat!=='number'||typeof args.lng!=='number'||!Number.isFinite(args.lat)||!Number.isFinite(args.lng)||Math.abs(args.lat)>90||Math.abs(args.lng)>180)return error('GPS_INVALID');
   if(typeof args.accuracy!=='number'||!Number.isFinite(args.accuracy)||args.accuracy<=0||args.accuracy>150)return error('GPS_ACCURACY');
   const site=tables.nearest(employee,data.sites,args.lat,args.lng);
   if(!site)return error('SITE_NOT_FOUND');
   if(site.distance>site.radius)return error('OUT_OF_RANGE');
   const type=args.type;
   if(today.some(r=>r.time>=now.time))return error('CLOCK_ORDER_INVALID');
   if(last&&last.type==='下班')return error('CLOCK_DAY_CLOSED');
   if(type==='上班'&&last)return error('CLOCK_ALREADY_STARTED');
   const checkoutWithRequest=type==='下班'&&!ins.length&&!!tx.hasClockInRequest?.(employee,now.date);
   if(type!=='上班'&&!ins.length&&!checkoutWithRequest)return error('CLOCK_START_REQUIRED');
   if(type==='返回'&&!outside)return error('CLOCK_LEAVE_REQUIRED');
   if((type==='中途離開'||type==='下班')&&outside)return error('CLOCK_RETURN_REQUIRED');
   if(args.missingAfter!==undefined)return error('CLOCK_STATE_CHANGED');
   const segment=last?(last.segment||1)+(type==='返回'?1:0):1;
   // Preserve the existing one-minute duplicate rule, even across punch types.
   if(mine.some(r=>r.date===now.date&&r.time.slice(0,5)===now.time.slice(0,5)))return error('SAME_MINUTE');
   if(eligible&&operation==='GPS_CLOCK'&&args.type==='上班'&&flags.SHIFT_DRAIN)return error('SHIFT_ROLLOUT_PAUSED');
   let selectedShift='STANDARD';
   if(args.shiftCode!==undefined&&!['STANDARD','EARLY'].includes(args.shiftCode))return error('SHIFT_INVALID');
   if(!eligible&&args.shiftCode!==undefined&&args.shiftCode!=='STANDARD')return error('SHIFT_NOT_ALLOWED');
   if(eligible){
    if(args.type==='上班'||checkoutWithRequest){
     if(args.shiftCode===undefined)return error('SHIFT_REQUIRED');
     selectedShift=args.shiftCode;
    }else{
     if(ins.length!==1||!['STANDARD','EARLY'].includes(ins[0].shiftCode))return error('SHIFT_IN_NOT_CONFIRMED');
     selectedShift=ins[0].shiftCode;
     if(args.shiftCode!==undefined&&args.shiftCode!==selectedShift)return error('SHIFT_MISMATCH');
    }
   }
   const row={segment,shiftCode:selectedShift,requestId:args.requestId,kind:'CLOCK',employeeId:employee.employeeId,company:employee.company,date:now.date,time:now.time,
    type:args.type,source:'GPS',siteCode:site.code,siteName:site.name,distanceMeters:Math.round(site.distance),accuracyMeters:Math.round(args.accuracy),utcTime:now.utc};
   tx.create(row);
   return {ok:true,duplicate:false,request:summary(row)};
  });}catch(_){return {ok:false,code:'UNKNOWN',persisted:null};}
 }
 return Object.freeze({handle});
}
module.exports={create};

return module.exports;})();

module.exports = V2StaffClock;
