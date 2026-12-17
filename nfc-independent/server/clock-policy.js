'use strict';
// Sequence and shift rules are traced to the deployed V2StaffClock v33.
var NfcClockPolicy = (function () {
  const types = ['上班', '下班', '中途離開', '返回'];
  function policy(rows, date, hasClockInRequest) {
    const today = rows.filter(row => row.date === date).sort((a, b) => a.time.localeCompare(b.time));
    const ins = today.filter(row => row.type === '上班');
    if (ins.length > 1) throw Error('NORMAL_DUPLICATE');
    const last = today[today.length - 1];
    const outside = last && last.type === '中途離開';
    let allowed;
    if (last && last.type === '下班') allowed = [];
    else if (!ins.length) allowed = last ? (hasClockInRequest ? ['下班'] : []) : (hasClockInRequest ? ['上班', '下班'] : ['上班']);
    else allowed = outside ? ['返回'] : ['中途離開', '下班'];
    return {today, ins, last, outside, allowed};
  }
  function prepare({rows, now, employee, hasClockInRequest = false, type, shiftCode}) {
    if (!types.includes(type)) throw Error('CLOCK_INPUT_INVALID');
    const state = policy(rows, now.date, hasClockInRequest);
    const {today, ins, last, outside} = state;
    if (today.some(row => row.time >= now.time)) throw Error('CLOCK_ORDER_INVALID');
    if (last && last.type === '下班') throw Error('CLOCK_DAY_CLOSED');
    if (type === '上班' && last) throw Error('CLOCK_ALREADY_STARTED');
    const withRequest = type === '下班' && !ins.length && hasClockInRequest;
    if (type !== '上班' && !ins.length && !withRequest) throw Error('CLOCK_START_REQUIRED');
    if (type === '返回' && !outside) throw Error('CLOCK_LEAVE_REQUIRED');
    if ((type === '中途離開' || type === '下班') && outside) throw Error('CLOCK_RETURN_REQUIRED');
    if (today.some(row => row.time.slice(0, 5) === now.time.slice(0, 5))) throw Error('SAME_MINUTE');
    if (shiftCode !== undefined && !['STANDARD', 'EARLY'].includes(shiftCode)) throw Error('SHIFT_INVALID');
    if (!employee.shiftEligible && shiftCode !== undefined && shiftCode !== 'STANDARD') throw Error('SHIFT_NOT_ALLOWED');
    let selectedShift = 'STANDARD';
    if (employee.shiftEligible) {
      if (type === '上班' || withRequest) {
        if (shiftCode === undefined) throw Error('SHIFT_REQUIRED');
        selectedShift = shiftCode;
      } else {
        if (ins.length !== 1 || !['STANDARD', 'EARLY'].includes(ins[0].shiftCode)) throw Error('SHIFT_IN_NOT_CONFIRMED');
        selectedShift = ins[0].shiftCode;
        if (shiftCode !== undefined && shiftCode !== selectedShift) throw Error('SHIFT_MISMATCH');
      }
    }
    return {segment: last ? (last.segment || 1) + (type === '返回' ? 1 : 0) : 1, shiftCode: selectedShift};
  }
  const errors = ['CLOCK_INPUT_INVALID', 'CLOCK_ORDER_INVALID', 'CLOCK_DAY_CLOSED', 'CLOCK_ALREADY_STARTED', 'CLOCK_START_REQUIRED', 'CLOCK_LEAVE_REQUIRED', 'CLOCK_RETURN_REQUIRED', 'SAME_MINUTE', 'SHIFT_INVALID', 'SHIFT_NOT_ALLOWED', 'SHIFT_REQUIRED', 'SHIFT_IN_NOT_CONFIRMED', 'SHIFT_MISMATCH'];
  return {types, policy, prepare, errors};
})();
if (typeof module !== 'undefined') module.exports = NfcClockPolicy;
