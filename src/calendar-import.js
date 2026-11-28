const SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
const COOKIE = "__Secure-almanac-calendar-import";
const STATE_COOKIE = "__Secure-almanac-import-state";
const SESSION_SECONDS = 30 * 24 * 60 * 60;
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_CALENDAR_URL = "https://www.googleapis.com/calendar/v3/";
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

async function getGrant(request, env, helpers) {
  const session = helpers.requestCookie(request, COOKIE);
  if (!session) return null;
  try {
    const grant = await helpers.decryptGoogleGrant(env, session);
    return grant.type === "calendar-import" && grant.expiresAt > Date.now() ? grant : null;
  } catch {
    return null;
  }
}

async function googleItems(token, path, params) {
  const url = new URL(GOOGLE_CALENDAR_URL + path);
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
  throw new Error("Calendar has too many results. Select a dedicated import calendar.");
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
  const items = await googleItems(token, "calendars/" + encodeURIComponent(calendarId) + "/events", {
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

export async function handleCalendarImport(request, env, url, action, helpers) {
  const {listResponse: reply} = helpers;
  const allowed = helpers.gmailAllowedOrigin(url);
  const configured = !!(allowed && env.GMAIL_CLIENT_ID && env.GMAIL_CLIENT_SECRET && env.GMAIL_TOKEN_KEY);
  const method = request.method;
  if (action === "status" && method === "GET")
    return reply({configured, connected:configured && !!await getGrant(request, env, helpers)});
  if (!configured) return reply({error:"Calendar import is unavailable on this deployment."},503);

  const callbackPath = "/api/auth/google";
  const returnUrl = "/?calendarImport=";
  if (action === "start" && method === "GET") {
    await helpers.ensureGmailTables(env.DB);
    const now = Date.now();
    const nonce = "import." + helpers.b64url(crypto.getRandomValues(new Uint8Array(32)));
    await env.DB.batch([
      env.DB.prepare("DELETE FROM gmail_oauth_state WHERE expires_at<?").bind(now),
      env.DB.prepare("INSERT INTO gmail_oauth_state (nonce,expires_at) VALUES (?,?)").bind(nonce,now+600000)
    ]);
    const params = new URLSearchParams({client_id:env.GMAIL_CLIENT_ID, redirect_uri:helpers.gmailRedirect(url),
      response_type:"code", scope:SCOPE, access_type:"offline", prompt:"consent select_account", state:nonce});
    return redirect("https://accounts.google.com/o/oauth2/v2/auth?" + params, [cookie(STATE_COOKIE,nonce,600,callbackPath)]);
  }
  if (action === "callback" && method === "GET" && url.pathname === callbackPath + "/callback") {
    const clear = cookie(STATE_COOKIE,"",0,callbackPath);
    const fail = () => redirect(returnUrl + "failed",[clear]);
    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");
    if (!code || !state || state !== helpers.requestCookie(request, STATE_COOKIE)) return fail();
    const saved = await env.DB.prepare("DELETE FROM gmail_oauth_state WHERE nonce=? AND expires_at>=? RETURNING nonce")
      .bind(state,Date.now()).first();
    if (!saved) return fail();
    try {
      const token = await exchange(env,{code, redirect_uri:helpers.gmailRedirect(url), grant_type:"authorization_code"});
      if (!token?.refresh_token || !token.scope?.split(/\s+/).includes(SCOPE)) return fail();
      const encrypted = await helpers.encryptGmail(env, JSON.stringify({type:"calendar-import",
        refresh_token:token.refresh_token, expiresAt:Date.now()+SESSION_SECONDS*1000}));
      if (encrypted.length > 3800) return fail();
      return redirect(returnUrl + "connected",[clear,cookie(COOKIE,encrypted,SESSION_SECONDS)]);
    } catch {
      return fail();
    }
  }

  if (method !== "POST" || !["disconnect","calendars","events"].includes(action)) return reply({error:"Not found"},404);
  if (request.headers.get("origin") !== allowed) return reply({error:"Invalid request origin"},403);
  if (action === "disconnect")
    return new Response(null,{status:204,headers:{"set-cookie":cookie(COOKIE,"",0),"cache-control":"no-store"}});
  const grant = await getGrant(request, env, helpers);
  if (!grant) return reply({error:"Reconnect Google Calendar for imports."},403);
  try {
    const token = await exchange(env,{refresh_token:grant.refresh_token, grant_type:"refresh_token"});
    if (!token?.access_token) return reply({error:"Reconnect Google Calendar for imports."},403);
    if (action === "calendars") {
      const items = await googleItems(token.access_token, "users/me/calendarList", {
        minAccessRole:"writer", fields:"nextPageToken,items(id,summary,summaryOverride,primary)", maxResults:"250"
      });
      return reply(items.map(item => ({id:item.id, name:item.summaryOverride || item.summary, primary:!!item.primary})));
    }
    const input = await request.json().catch(() => null);
    if (typeof input?.calendarId !== "string" || !input.calendarId.trim() || input.calendarId.length > 512)
      return reply({error:"Choose a Google calendar."},400);
    return reply(await importEvents(env.DB, token.access_token, input.calendarId, helpers));
  } catch (error) {
    return reply({error:error.status === 403
      ? "Google denied Calendar access. Check the selected calendar and that the Calendar API is enabled."
      : "Could not read Google Calendar. Check the selected calendar or try a dedicated import calendar."},502);
  }
}

