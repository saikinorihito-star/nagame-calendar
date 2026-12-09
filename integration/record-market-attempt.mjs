// Adapter for one invocation of the existing worker. Each callback executes once.
// begin and finish commit separately from the close insertion. They receive no prices.
export async function recordMarketAttempt({begin,finish,acquireAndVerify,insertVerified}){
  let id;
  try{id=await begin()}catch{/* Diagnosis outages must not interrupt the scheduled work. */}
  let outcome='unknown';
  try{
    const acquisition=await acquireAndVerify();
    if(acquisition.status==='failed')outcome='acquire_failed';
    if(acquisition.status!=='verified_all_three')return acquisition;
    const write=await insertVerified(acquisition);
    if(write.status==='confirmed')outcome='saved';
    if(write.status==='rejected')outcome='verified_insert_rejected';
    return write;
  }finally{
    if(id!=null){
      try{await finish(id,outcome)}catch{/* Keep the uncompleted attempt visible as unknown. */}
    }
  }
}
