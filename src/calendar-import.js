const SESSION_SECONDS = 30 * 24 * 60 * 60;
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_CALENDAR_URL = "https://www.googleapis.com/calendar/v3/";
const GOOGLE_TASKS_URL = "https://tasks.googleapis.com/tasks/v1/";
const stockholm = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Stockholm", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function cookie(name, value, age, path = "/api") {
  return name + "=" + value + "; Path=" + path + "; HttpOnly; Secure; SameSite=Lax; Max-Age=" + age;
}

function redirect(responseUrl, cookies = []) {
  const headers = new Headers({location:responseUrl, "cache-control":"no-store", "referrer-policy":"no-referrer"});
  for (const value of cookies) headers.append("set-cookie", value);
  return new Response(null, {status:303, headers});
}

async function exchange(env, params) {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method:"POST", signal:AbortSignal.timeout(10000),
    body:new URLSearchParams({client_id:env.GMAIL_CLIENT_ID, client_secret:env.GMAIL_CLIENT_SECRET, ...params})
  });
  return response.ok ? response.json() : null;
}

async function getGrant(request, env, integration, helpers) {
  const session = helpers.requestCookie(request, integration.cookie);
  if (!session) return null;
  try {
    const grant = await helpers.decryptGoogleGrant(env, session);
    return grant.type === integration.type && grant.expiresAt > Date.now() ? grant : null;
  } catch {
    return null;
  }
}

async function googleItems(token, endpoint, path, params) {
  const url = new URL(endpoint + path);
  url.search = new URLSearchParams(params);
  const items = [];
  for (let page = 0; page < 10; page++) {
    const response = await fetch(url, {headers:{authorization:"Bearer " + token}, signal:AbortSignal.timeout(10000)});
    if (!response.ok) throw Object.assign(new Error("Calendar request failed"), {status:response.status});
    const data = await response.json();
    items.push(...(data.items || []));
    if (!data.nextPageToken) return items;
    url.searchParams.set("pageToken", data.nextPageToken);
  }
  throw new Error("Google returned too many results.");
}

function localDateTime(timestamp) {
  const parts = Object.fromEntries(stockholm.formatToParts(timestamp).map(({type,value}) => [type,value]));
  return {date:parts.year + "-" + parts.month + "-" + parts.day, time:parts.hour + ":" + parts.minute};
}

function calendarEvent(item, helpers) {
  if (!item.id || !item.summary?.trim() || !item.start || !item.end || item.status === "cancelled") return null;
  if (item.visibility === "private" || item.visibility === "confidential") return null;
  // Almanac's outgoing invitations already have a corresponding local event.
  if (/^[a-f0-9]{64}$/.test(item.id) && item.attendees?.length) return null;
  const allDay = !!item.start.date;
  const start = allDay ? {date:item.start.date, time:""} : localDateTime(Date.parse(item.start.dateTime));
  const endDate = allDay ? helpers.inviteDatePlus(item.end.date, -1)
    : localDateTime(Date.parse(item.end.dateTime) - 1).date;
  return helpers.normalize({title:item.summary, ...start, endDate, category:"personal"});
}

async function importEvents(db, token, calendarId, helpers) {
  const now = Date.now();
  const items = await googleItems(token, GOOGLE_CALENDAR_URL, "calendars/" + encodeURIComponent(calendarId) + "/events", {
    timeMin:new Date(now - 24 * 60 * 60 * 1000).toISOString(),
    timeMax:new Date(now + 366 * 24 * 60 * 60 * 1000).toISOString(),
    singleEvents:"true", showDeleted:"false", eventTypes:"default", maxResults:"250",
    fields:"nextPageToken,items(id,summary,start,end,status,visibility,attendees(email))"
  });
  const today = localDateTime(now).date;
  const events = [];
  for (const item of items) {
    const event = calendarEvent(item, helpers);
    if (!event || (event.endDate || event.date) < today) continue;
    events.push({key:JSON.stringify([calendarId,item.id]), id:crypto.randomUUID(), ...event});
  }
  if (!events.length) return {imported:0};
  await db.prepare("CREATE TABLE IF NOT EXISTS google_calendar_imports (source_key TEXT PRIMARY KEY)").run();
  let imported = 0;
  for (let offset = 0; offset < events.length; offset += 50) {
    const rows = JSON.stringify(events.slice(offset, offset + 50));
    const [result] = await db.batch([
      db.prepare(`INSERT INTO events (id, title, date, time, category, notes, created_at, end_date)
        SELECT value->>'id', value->>'title', value->>'date', value->>'time', value->>'category', '', ?, value->>'endDate'
        FROM json_each(?) WHERE NOT EXISTS
          (SELECT 1 FROM google_calendar_imports WHERE source_key=value->>'key')`).bind(now, rows),
      db.prepare("INSERT OR IGNORE INTO google_calendar_imports SELECT value->>'key' FROM json_each(?)").bind(rows)
    ]);
    imported += result.meta.changes;
  }
  return {imported};
}

async function importTasks(db, token, listId, helpers) {
  const items = await googleItems(token, GOOGLE_TASKS_URL, "lists/" + encodeURIComponent(listId) + "/tasks", {
    showCompleted:"false", showHidden:"false", showDeleted:"false", maxResults:"100",
    fields:"nextPageToken,items(id,title,due,status,deleted,hidden)"
  });
  const tasks = items.filter(item => item.id && item.title?.trim() && item.status === "needsAction" && !item.deleted && !item.hidden)
    .map(item => {
      const title = item.title.trim();
      const shoppingItem = /^buy\s+(.+)$/i.exec(title)?.[1].trim();
      return {key:JSON.stringify([listId,item.id]), id:crypto.randomUUID(),
        title:title.slice(0,500), dueDate:helpers.optionalDate(item.due?.slice(0,10)),
        shoppingItem:shoppingItem?.slice(0,200) || null};
    });
  if (!tasks.length) return {imported:0};
  const hasShopping = tasks.some(task => task.shoppingItem);
  if (hasShopping) await helpers.ensureLists(db);
  await db.prepare("CREATE TABLE IF NOT EXISTS google_task_imports (source_key TEXT PRIMARY KEY)").run();
  const now = Date.now();
  let imported = 0;
  let shopping = 0;
  let shoppingPending = 0;
  const unseen = "NOT EXISTS (SELECT 1 FROM google_task_imports WHERE source_key=value->>'key')";
  for (let offset = 0; offset < tasks.length; offset += 50) {
    const rows = JSON.stringify(tasks.slice(offset, offset + 50));
    const statements = [
      db.prepare(`INSERT INTO tasks (id, text, due_date, done, created_at, completed_at)
        SELECT value->>'id', value->>'title', value->>'dueDate', 0, ?, NULL
        FROM json_each(?) WHERE value->>'shoppingItem' IS NULL AND ${unseen}`).bind(now, rows)
    ];
    if (hasShopping) statements.push(
      db.prepare(`INSERT INTO checklist_items (id, list_id, label)
        SELECT value->>'id', 'shopping', value->>'shoppingItem' FROM json_each(?)
        WHERE value->>'shoppingItem' IS NOT NULL AND ${unseen}
          AND NOT EXISTS (SELECT 1 FROM checklist_locks WHERE list_id='shopping')`).bind(rows)
    );
    statements.push(db.prepare(`INSERT OR IGNORE INTO google_task_imports
      SELECT value->>'key' FROM json_each(?) WHERE EXISTS (SELECT 1 FROM tasks WHERE id=value->>'id')
        ${hasShopping ? "OR EXISTS (SELECT 1 FROM checklist_items WHERE id=value->>'id')" : ""}`).bind(rows));
    if (hasShopping) statements.push(db.prepare(`SELECT COUNT(*) AS pending FROM json_each(?)
      WHERE value->>'shoppingItem' IS NOT NULL AND ${unseen}`).bind(rows));
    const results = await db.batch(statements);
    imported += results[0].meta.changes;
    if (hasShopping) {
      shopping += results[1].meta.changes;
      shoppingPending += results.at(-1).results[0].pending;
    }
  }
  return {imported, shopping, shoppingPending};
}

const integrations = {
  "calendar-import": {
    type:"calendar-import", label:"Google Calendar", scope:"https://www.googleapis.com/auth/calendar.readonly",
    cookie:"__Secure-almanac-calendar-import", stateCookie:"__Secure-almanac-import-state",
    statePrefix:"import.", returnParam:"calendarImport", listAction:"calendars", importAction:"events",
    selection:"calendarId", importItems:importEvents,
    async listSources(token) {
      const items = await googleItems(token, GOOGLE_CALENDAR_URL, "users/me/calendarList", {
        minAccessRole:"writer", fields:"nextPageToken,items(id,summary,summaryOverride,primary)", maxResults:"250"
      });
      return items.map(item => ({id:item.id, name:item.summaryOverride || item.summary, primary:!!item.primary}));
    }
  },
  "tasks-import": {
    type:"tasks-import", label:"Google Tasks", scope:"https://www.googleapis.com/auth/tasks.readonly",
    cookie:"__Secure-almanac-tasks-import", stateCookie:"__Secure-almanac-tasks-import-state",
    statePrefix:"tasks-import.", returnParam:"tasksImport", listAction:"lists", importAction:"tasks",
    selection:"listId", importItems:importTasks,
    async listSources(token) {
      const items = await googleItems(token, GOOGLE_TASKS_URL, "users/@me/lists", {
        fields:"nextPageToken,items(id,title)", maxResults:"1000"
      });
      return items.map(item => ({id:item.id, name:item.title}));
    }
  }
};

export async function handleGoogleImport(request, env, url, action, type, helpers) {
  const integration = integrations[type];
  const {label, scope, stateCookie, statePrefix, listAction, importAction, selection} = integration;
  const {listResponse: reply} = helpers;
  const allowed = helpers.gmailAllowedOrigin(url);
  const configured = !!(allowed && env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_TOKEN_KEY);
  const method = request.method;
  if (action === "status" && method === "GET")
    return reply({configured, connected:configured && !!await getGrant(request, env, integration, helpers)});
  if (!configured) return reply({error:label + " import is unavailable on this deployment."},503);

  const callbackPath = "/api/auth/google";
  const returnUrl = "/?" + integration.returnParam + "=";
  if (action === "start" && method === "GET") {
    await helpers.ensureGmailTables(env.DB);
    const now = Date.now();
    const nonce = statePrefix + helpers.b64url(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.batch([
      env.DB.prepare("DELETE FROM gmail_oauth_state WHERE expires_at<?").bind(now),
      env.DB.prepare("INSERT INTO gmail_oauth_state (nonce,expires_at) VALUES (?,?)").bind(nonce,now+600000)
    ]);
    const params = new URLSearchParams({client_id:env.GMAIL_CLIENT_ID, redirect_uri:helpers.gmailRedirect(url),
      response_type:"code", scope, access_type:"offline", prompt:"consent select_account", state:nonce});
    return redirect("https://accounts.google.com/o/oauth2/v2/auth?" + params, [cookie(stateCookie,nonce,600,callbackPath)]);
  }
  if (action === "callback" && method === "GET" && url.pathname === callbackPath + "/callback") {
    const clear = cookie(stateCookie,"",0,callbackPath);
    const fail = () => redirect(returnUrl + "failed",[clear]);
    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");
    if (!code || !state?.startsWith(statePrefix) || state !== helpers.requestCookie(request, stateCookie)) return fail();
    const saved = await env.DB.prepare("DELETE FROM gmail_oauth_state WHERE nonce=? AND expires_at>=? RETURNING nonce")
      .bind(state,Date.now()).first();
    if (!saved) return fail();
    try {
      const token = await exchange(env,{code, redirect_uri:helpers.gmailRedirect(url), grant_type:"authorization_code"});
      if (!token?.refresh_token || !token.scope?.split(/\s+/).includes(scope)) return fail();
      const encrypted = await helpers.encryptGmail(env, JSON.stringify({type,
        refresh_token:token.refresh_token, expiresAt:Date.now()+SESSION_SECONDS*1000}));
      if (encrypted.length > 3800) return fail();
      return redirect(returnUrl + "connected",[clear,cookie(integration.cookie,encrypted,SESSION_SECONDS)]);
    } catch {
      return fail();
    }
  }

  if (method !== "POST" || !["disconnect",listAction,importAction].includes(action)) return reply({error:"Not found"},404);
  if (request.headers.get("origin") !== allowed) return reply({error:"Invalid request origin"},403);
  if (action === "disconnect")
    return new Response(null,{status:204,headers:{"set-cookie":cookie(integration.cookie,"",0),"cache-control":"no-store"}});
  const grant = await getGrant(request, env, integration, helpers);
  if (!grant) return reply({error:"Reconnect " + label + " for imports."},403);
  try {
    const token = await exchange(env,{refresh_token:grant.refresh_token, grant_type:"refresh_token"});
    if (!token?.access_token) return reply({error:"Reconnect " + label + " for imports."},403);
    if (action === listAction) return reply(await integration.listSources(token.access_token));
    const input = await request.json().catch(() => null);
    const sourceId = input?.[selection];
    if (typeof sourceId !== "string" || !sourceId.trim() || sourceId.length > 512 || (type === "tasks-import" && sourceId === "@default"))
      return reply({error:"Choose a list or calendar to import."},400);
    return reply(await integration.importItems(env.DB, token.access_token, sourceId, helpers));
  } catch (error) {
    return reply({error:error.status === 403
      ? "Google denied access. Check the selected source and that the " + label + " API is enabled."
      : "Could not read " + label + ". Check the selected source and try again."},502);
  }
}

