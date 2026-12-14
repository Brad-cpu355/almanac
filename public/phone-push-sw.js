self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));

self.addEventListener("push",event=>{
  let payload;
  try { payload=event.data?.json(); } catch {}
  const wash=payload?.kind==="wash";
  event.waitUntil(Promise.all([self.registration.showNotification(wash?(payload.test?"Test · Wash times":"Tomorrow’s wash times"):"Almanac",{
    body:wash?payload.body:"Test notification from Almanac.",
    tag:wash?(payload.test?"almanac-wash-test":"almanac-wash-"+payload.day):"almanac-test",
    data:{path:wash?"/?wash="+payload.day:"/"}
  }), self.navigator.setAppBadge?.(1)?.catch(()=>{})]));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    await self.navigator.clearAppBadge?.()?.catch(()=>{});
    const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const home=windows.find(client=>new URL(client.url).pathname==="/");
    const target=event.notification.data?.path||"";
    const path=/^\/\?wash=\d{4}-\d{2}-\d{2}$/.test(target)?target:"/";
    if(home){
      if(path!=="/")await home.navigate(path);
      return home.focus();
    }
    return self.clients.openWindow(path);
  })());
});
