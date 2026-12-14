async function pushConfig(){
  const response=await fetch("/api/phone-push",{cache:"no-store"});
  if(!response.ok) throw new Error("Phone notifications are unavailable for this account.");
  return response.json();
}

export async function phonePushRequest(action,profile){
  if(!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)){
    throw new Error("Open Almanac as an installed web app or in a browser that supports notifications.");
  }
  const disabling=action==="disable-wash";
  if(!disabling && await Notification.requestPermission()!=="granted"){
    throw new Error("Allow Almanac notifications in your phone or browser settings.");
  }
  await navigator.serviceWorker.register("/phone-push-sw.js");
  const worker=await navigator.serviceWorker.ready;
  let subscription=await worker.pushManager.getSubscription();
  if(!subscription && disabling)return;
  if(!subscription){
    const {publicKey}=await pushConfig();
    const key=Uint8Array.from(atob(publicKey.replace(/-/g,"+").replace(/_/g,"/")),character=>character.charCodeAt(0));
    subscription=await worker.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
  }
  const serializeKey=name=>{
    const value=subscription.getKey(name);
    if(!value)throw new Error("The phone did not provide notification encryption keys.");
    return btoa(String.fromCharCode(...new Uint8Array(value)));
  };
  const keys=disabling?undefined:{p256dh:serializeKey("p256dh"),auth:serializeKey("auth")};
  const result=await fetch("/api/phone-push",{
    method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({endpoint:subscription.endpoint,action,profile,keys})
  });
  const outcome=await result.json();
  if(outcome.expired){
    await subscription.unsubscribe();
    throw new Error("Your previous subscription expired. Try again to enable a new subscription.");
  }
  if(!result.ok)throw new Error(outcome.error);
  return outcome;
}

export function addPhonePushControls(panel){
  const settings=document.createElement("details");
  settings.id="home-phone-push";
  const heading=document.createElement("summary");
  heading.textContent="Phone notifications";
  settings.append(heading);
  const status=document.createElement("p");
  status.className="hint";
  status.setAttribute("role","status");
  const send=document.createElement("button");
  send.type="button";
  send.className="btn btn-ghost";
  send.textContent="Send test notification";
  status.textContent="On iPhone, open Almanac from its Home Screen icon to send a test.";
  send.onclick=async()=>{
    send.disabled=true;
    try{
      await phonePushRequest("test");
      status.textContent="Test sent. Check your phone’s notifications.";
    }catch(error){
      status.textContent=error.message;
    }finally{
      send.disabled=false;
    }
  };
  settings.append(status,send);
  panel.append(settings);
}
