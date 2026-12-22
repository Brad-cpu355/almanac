const endpoint="/api/energy-efficiency-project";
const $=id=>document.getElementById(id);
const labels={"very-high":"Very high",high:"High",medium:"Medium",low:"Low",planned:"Planned","in-progress":"In progress",blocked:"Blocked",done:"Completed"};
const formatDate=value=>new Date(`${value}T00:00:00Z`).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
const node=(tag,text,className)=>{const element=document.createElement(tag);if(text!==undefined)element.textContent=text;if(className)element.className=className;return element;};
let actions=[],editing=null;
const form=$("action-form"),dialog=$("action-dialog");

function field(label,value,className){const cell=node("div",undefined,className);cell.append(node("small",label),node("p",value));return cell;}
function render(){
  const completed=actions.filter(action=>action.status==="done").length;
  $("progress").textContent=`${completed} of ${actions.length} completed`;
  $("progress-bar").max=Math.max(actions.length,1);$("progress-bar").value=completed;
  const filter=$("filter").value;
  const visible=actions.filter(action=>filter==="all"||(filter==="done"?action.status==="done":action.status!=="done"));
  $("actions").replaceChildren(...visible.map(action=>{
    const card=node("article",undefined,"project-action");card.dataset.status=action.status;
    const title=node("div",undefined,"title");title.append(node("small",action.category),node("h3",action.title),node("p",action.details));
    const priority=field("Priority",labels[action.priority],"priority");priority.dataset.priority=action.priority;
    const savings=field("Estimated savings",action.estimatedSavings||"To be assessed","savings");
    if(action.verifiedSavings)savings.append(field("Verified savings",action.verifiedSavings,"verified"));
    const status=field("Status",labels[action.status],action.status==="done"?"status-done":"");
    const edit=node("button","Edit","secondary");edit.type="button";edit.setAttribute("aria-label",`Edit ${action.title}`);edit.addEventListener("click",()=>openAction(action));
    card.append(title,priority,field("Target date",formatDate(action.targetDate)),savings,status,edit);return card;
  }));
  $("status").textContent=visible.length?"":filter==="done"?"No actions completed yet.":"No actions to show.";
}
function openAction(action){
  editing=action;form.reset();$("dialog-title").textContent=action?"Edit action":"Add action";$("form-status").textContent="";
  if(action)for(const name of ["title","category","priority","targetDate","status","details","estimatedSavings","verifiedSavings"])form.elements[name].value=action[name];
  else{form.elements.priority.value="medium";form.elements.targetDate.value=new Intl.DateTimeFormat("sv-SE",{timeZone:"Europe/Stockholm",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());}
  dialog.showModal();form.elements.title.focus();
}
async function load(){
  try{const response=await fetch(endpoint,{cache:"no-store"});if(!response.ok)throw Error("Could not load the project.");const result=await response.json();actions=result.actions;render();}
  catch(error){$("status").textContent=error.message;}
}
$("add-action").addEventListener("click",()=>openAction(null));$("cancel-action").addEventListener("click",()=>dialog.close());$("filter").addEventListener("change",render);
form.addEventListener("submit",async event=>{
  event.preventDefault();const button=form.querySelector('button[type="submit"]');button.disabled=true;$("cancel-action").disabled=true;
  try{const body={...Object.fromEntries(new FormData(form)),id:editing?.id??null,updatedAt:editing?.updatedAt??null};
    const response=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});const result=await response.json();if(!response.ok)throw Error(result.error||"Could not save action.");actions=result.actions;dialog.close();render();}
  catch(error){$("form-status").textContent=error.message;}
  finally{button.disabled=false;$("cancel-action").disabled=false;}
});
void load();
