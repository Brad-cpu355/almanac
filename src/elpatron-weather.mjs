const url="https://opendata-download-metobs.smhi.se/api/version/latest/parameter/1/station/52350/period/latest-months/data.json";
export async function smhiAverage(start,end) {
  const response=await fetch(url,{signal:AbortSignal.timeout(15000)});
  if(!response.ok)throw new Error("SMHI weather data is unavailable.");
  const data=await response.json();
  const points=data.value.filter(p=>Number.isFinite(p.date)&&Number.isFinite(Number(p.value))&&p.value!=="")
    .map(p=>({date:p.date,value:Number(p.value)})).sort((a,b)=>a.date-b.date);
  const before=points.findLast(p=>p.date<=start),after=points.find(p=>p.date>=end),last=points.at(-1);
  if(!before||!last||start-before.date>7200000||end-last.date>7200000)throw new Error("SMHI does not cover this period yet. Enter an outdoor average manually or try again later.");
  const knots=[start,...points.filter(p=>p.date>start&&p.date<end).map(p=>p.date),end];
  function tempAt(ms){
    const a=points.findLast(p=>p.date<=ms),b=points.find(p=>p.date>=ms);
    if(!a)throw new Error("Missing SMHI observations.");
    if(!b)return a.value;
    if(b.date-a.date>7200000)throw new Error("The SMHI period contains a weather-data gap.");
    return a.date===b.date?a.value:a.value+(b.value-a.value)*(ms-a.date)/(b.date-a.date);
  }
  let integral=0;
  for(let i=1;i<knots.length;i++){
    const length=knots[i]-knots[i-1];
    if(length>7200000)throw new Error("The SMHI period contains a weather-data gap.");
    integral+=length*(tempAt(knots[i-1])+tempAt(knots[i]))/2;
  }
  return {outdoor:integral/(end-start),source:"SMHI hourly",tailMinutes:after?0:Math.round((end-last.date)/60000)};
}
