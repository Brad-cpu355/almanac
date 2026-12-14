self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));

self.addEventListener("push",event=>{
  event.waitUntil(Promise.all([self.registration.showNotification("Almanac",{
    body:"Test notification from Almanac.", tag:"almanac-test"
  }), self.navigator.setAppBadge?.(1)?.catch(()=>{})]));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    await self.navigator.clearAppBadge?.()?.catch(()=>{});
    const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const home=windows.find(client=>new URL(client.url).pathname==="/");
    if(home) return home.focus();
    return self.clients.openWindow("/");
  })());
});
