globalThis.AlmanacInbox = (() => {
  const entities = {quot:'"', apos:"'", amp:"&", lt:"<", gt:">", nbsp:" ", aring:"å", auml:"ä", ouml:"ö", Aring:"Å", Auml:"Ä", Ouml:"Ö"};
  function clean(value) {
    return String(value || "").replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (original,key) => {
      if (key[0] !== "#") return Object.hasOwn(entities,key) ? entities[key] : original;
      const n = Number(key.slice(1).replace(/^x/i,"0x"));
      return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : original;
    }).replace(/\s+/g," ").trim();
  }

  function preview(item) {
    const subject = clean(item.subject) || "(No subject)";
    let heading = subject;
    let snippet = clean(item.snippet);
    if (/^Your latest notifications from Unikum\b/i.test(subject)) {
      snippet = snippet.replace(/^(?:Hello [^.]{1,80}\. )?In the last 24 hours, you, as guardian, have received these notifications[.:]\s*/i,"")
        .replace(/\s*Best regards,\s*$/i,"");
      const topic = snippet.match(/has written a message,\s*["“]([^"”]+)["”]/i);
      if (topic) {
        heading = topic[1];
        snippet = snippet.replace(topic[0],"").replace(/\s*\*\s*/g," · ").replace(/\s+\./,"").trim();
      }
    }
    const sender = clean(item.sender).replace(/\s*<[^>]+>$/,"").replace(/^"(.+)"$/,"$1");
    return {heading, snippet:snippet === heading ? "" : snippet, sender:sender || item.sender};
  }

  async function dismissSelected(scope, ids, post = fetch) {
    let failed = 0;
    for (const id of new Set(ids)) {
      try {
        const response = await post("/api/"+scope+"-email/review", {
          method:"POST", headers:{"content-type":"application/json"},
          body:JSON.stringify({id, decision:"dismiss"})
        });
        if (!response.ok || (await response.json()).status !== "dismissed") failed++;
      } catch { failed++; }
    }
    return failed;
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function button(text, primary=false) {
    const node = element("button",text,"btn "+(primary ? "btn-primary" : "btn-ghost"));
    node.type = "button";
    return node;
  }
  function label(input,text) {
    const field = element("label",text,"mail-field");
    input.before(field);
    field.append(input);
    return field;
  }

  function start(list, scope, reload, toast) {
    const bar = element("div",null,"mail-bar");
    const select = button("Select"), all = button("Select all"), dismissMany = button("Dismiss selected");
    const rows = [];
    let selecting = false;
    bar.append(select,all,dismissMany);
    list.append(bar);
    function selected() { return rows.filter(row => row.check.checked); }
    function refresh() {
      const count = selected().length;
      select.textContent = selecting ? "Cancel" : "Select";
      all.hidden = dismissMany.hidden = !selecting;
      all.textContent = count === rows.length ? "Clear all" : "Select all";
      dismissMany.textContent = "Dismiss ("+count+")";
      dismissMany.disabled = !count;
      for (const row of rows) {
        row.check.hidden = !selecting;
        row.controls.hidden = selecting;
        row.card.classList.toggle("mail-picked",row.check.checked);
      }
    }
    select.onclick = () => {
      selecting = !selecting;
      for (const row of rows) {
        row.check.checked = false;
        row.close();
      }
      refresh();
    };
    all.onclick = () => {
      const checked = selected().length !== rows.length;
      rows.forEach(row => row.check.checked = checked);
      refresh();
    };
    dismissMany.onclick = async () => {
      const ids = selected().map(row => row.id);
      if (!ids.length || !confirm("Dismiss "+ids.length+" selected messages from the "+scope+" inbox in Almanac? Originals stay in Gmail.")) return;
      list.inert = true;
      dismissMany.textContent = "Dismissing…";
      try {
        const failed = await dismissSelected(scope,ids);
        await reload();
        toast((ids.length-failed)+" dismissed"+(failed ? ", "+failed+" could not be confirmed" : ""),failed > 0);
      } finally {
        list.inert = false;
        refresh();
      }
    };
    refresh();

    return function add(item, panel, title, dismiss, review) {
      const data = preview(item);
      const card = element("article",null,"mail-card");
      card.dataset.searchEmail = item.id;
      const head = element("div",null,"mail-head");
      const check = element("input");
      check.type = "checkbox";
      check.hidden = true;
      check.setAttribute("aria-label","Select "+data.heading);
      check.onchange = refresh;
      const summary = element("div",null,"mail-summary");
      const received = new Date(item.receivedAt).toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric"});
      const meta = element("small",[data.sender,received,item.child && clean(item.child).replace(/^./,c=>c.toUpperCase())].filter(Boolean).join(" · "));
      const proposed = item.proposed;
      if (proposed?.date) meta.append(element("span","Suggested "+proposed.date+(proposed.time ? " "+proposed.time : ""),"mail-chip"));
      summary.append(meta,element("strong",data.heading));
      if (data.snippet) summary.append(element("p",data.snippet));
      head.append(check,summary);
      head.onclick = e => { if (selecting && e.target !== check) check.click(); };

      const controls = element("div",null,"mail-bar");
      const open = button("Review",true), task = button("Create task");
      controls.append(open,task,dismiss);
      panel.classList.add("mail-panel");
      const original = element("details",null,"mail-original");
      original.append(element("summary","Email details"));
      for (const value of [item.subject,item.sender,item.snippet]) {
        if (value) original.append(element("p",clean(value)));
      }
      panel.prepend(original);
      title.value = item.subject ? data.heading.slice(0,title.maxLength) : "";
      const slot = document.createComment("title");
      title.before(slot);
      const titleField = label(title,title.getAttribute("aria-label"));
      for (const field of panel.querySelectorAll("input,select")) {
        if (field !== title && field.hasAttribute("aria-label")) label(field,field.getAttribute("aria-label"));
      }
      const taskPanel = element("div",null,"mail-panel");
      const due = element("input");
      due.type = "date";
      const save = button("Save task",true);
      taskPanel.append(due,save);
      label(due,"Due date (optional)");
      save.onclick = async () => {
        if (!title.value.trim()) { toast("Enter a title for the task",true); title.focus(); return; }
        save.disabled = true;
        try { await review("task",due.value || null); }
        finally { save.disabled = false; }
      };
      function show(mode) {
        panel.hidden = mode !== "review";
        taskPanel.hidden = mode !== "task";
        open.setAttribute("aria-expanded",String(!panel.hidden));
        task.setAttribute("aria-expanded",String(!taskPanel.hidden));
        open.textContent = panel.hidden ? "Review" : "Close review";
        task.textContent = taskPanel.hidden ? "Create task" : "Cancel task";
        if (taskPanel.hidden) slot.after(titleField);
        else taskPanel.prepend(titleField);
        titleField.firstChild.textContent = taskPanel.hidden ? (scope === "school" ? "Calendar title" : "Personal event title") : "Task title";
        title.setAttribute("aria-label",titleField.firstChild.textContent);
      }
      open.onclick = () => show(panel.hidden ? "review" : "");
      task.onclick = () => show(taskPanel.hidden ? "task" : "");
      show("");
      rows.push({card,check,controls,id:item.id,close:()=>show("")});
      card.append(head,controls,panel,taskPanel);
      list.append(card);
    };
  }
  return {start,preview,dismissSelected};
})();
