// Adapter for one invocation of the existing worker. Each callback executes once.
// begin and finish commit separately from the close insertion. They receive no prices.
const fields=['nikkei','nikkeiChange','topix','topixChange','growth250','growth250Change'];

// Both rows use calendar field names and normalized, finite numeric values.
export function matchesSavedClose(sessionDate,expected,actual){
  return typeof sessionDate==='string' && expected?.date===sessionDate && actual?.date===sessionDate &&
    fields.every(field=>Number.isFinite(expected[field]) && expected[field]===actual[field]);
}

export async function recordMarketAttempt({sessionDate,begin,finish,acquireAndVerify,insertVerified,readSaved}){
  let id;
  try{id=await begin()}catch{/* Diagnosis outages must not interrupt the scheduled work. */}
  let outcome='unknown';
  try{
    const acquisition=await acquireAndVerify();
    if(acquisition.status==='failed')outcome='acquire_failed';
    if(acquisition.status!=='verified_all_three')return acquisition;
    const write=await insertVerified(acquisition);
    if(write.status==='rejected'){
      outcome='verified_insert_rejected';
      return write;
    }
    const actual=await readSaved(sessionDate);
    if(matchesSavedClose(sessionDate,acquisition.row,actual)){
      outcome='saved';
      return {status:'confirmed'};
    }
    return {status:'unknown'};
  }finally{
    if(id!=null){
      try{await finish(id,outcome)}catch{/* Keep the uncompleted attempt visible as unknown. */}
    }
  }
}
