self.addEventListener("push",event=>{
  event.waitUntil(self.registration.showNotification("Almanac",{
    body:"Test notification from Almanac.", tag:"almanac-test"
  }));
});
self.addEventListener("notificationclick",event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
    const home=windows.find(client=>new URL(client.url).pathname==="/");
    if(home) return home.focus();
    return self.clients.openWindow("/");
  })());
});
