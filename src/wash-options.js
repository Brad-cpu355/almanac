const localClock=new Intl.DateTimeFormat("sv-SE",{
  timeZone:"Europe/Stockholm",hour:"2-digit",minute:"2-digit",hourCycle:"h23"
});

export function washPushDue(timestamp){
  const clock=localClock.format(timestamp);
  return clock>="13:30" && clock<="22:00" && Number(clock.slice(-2))%15===0;
}

export function washSpotRange(slots){
  if(!slots?.length)return null;
  const rates=slots.map(({rate})=>rate);
  return {low:Math.min(...rates)*1.25,high:Math.max(...rates)*1.25};
}

export function rankWashOptions(slots,{now,minutes,kwh,deadline=Infinity,extra=0}){
  const duration=minutes*60000;
  const candidates=[];
  for(const first of slots){
    if(first.start<now)continue;
    const end=first.start+duration;
    if(end>deadline)break;
    let coveredUntil=first.start;
    let priceMinutes=0;
    for(const slot of slots){
      if(slot.end<=first.start)continue;
      if(slot.start!==coveredUntil || slot.start>=end)break;
      const clock=localClock.format(slot.start);
      if(clock>="01:00" && clock<"06:00")break;
      coveredUntil=Math.min(end,slot.end);
      priceMinutes+=(coveredUntil-slot.start)*slot.rate;
      if(coveredUntil===end)break;
    }
    if(coveredUntil===end){
      const spotCost=kwh*priceMinutes/duration;
      candidates.push({start:first.start,end,spotCost,estimatedCost:spotCost*1.25+kwh*extra});
    }
  }
  candidates.sort((a,b)=>a.spotCost-b.spotCost || a.start-b.start);
  const best=candidates[0]||null;
  const fallback=best && candidates.find(candidate=>
    (candidate.end<=best.start || candidate.start>=best.end) &&
    localClock.format(candidate.start)>="07:00" && localClock.format(candidate.end)<="22:00" &&
    candidate.end-candidate.start===duration &&
    localClock.format(candidate.start)<localClock.format(candidate.end)
  );
  return {best,fallback:fallback||null};
}
