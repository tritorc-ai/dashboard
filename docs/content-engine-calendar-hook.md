# Content Engine → planning calendar

When a post is approved in the Content Engine (Pipeline: Suggested → Approved) it is added to this dashboard's
planning calendar automatically. Moving it on to Production or Published updates the same calendar row's status.

## How it works

1. The Content Engine server saves the post, then sends a small request to the dashboard:
   `POST https://social.tritorc.com/api/hooks/content-engine` with the header `x-webhook-secret` and the body
   `{ id, topic, dueDate, channels, status }`.
2. The dashboard (`src/app/api/hooks/content-engine/route.ts`) creates one planning-calendar row per post:
   - date = the post's due date (today when it has none), topic = the post's topic, status = Planned
   - platforms: LinkedIn, Instagram, Facebook, Video = YouTube, WhatsApp = WhatsApp channel (and any extra medium
     added on the calendar). Blog, Email, Google Ads and similar channels are not social platforms and are left out.
   - sending the same post again never adds a second row; later stages only move the status forward
     (Production = In design, Published = Published), so dates and topics edited in the calendar are kept.

## Set-up (three steps, needs access to both servers)

### 1. Dashboard server

Add one line to `/etc/tritorc/social.env` (choose a long random value, for example from `openssl rand -hex 32`) and
restart: `sudo systemctl restart tritorc-social`.

```
CONTENT_ENGINE_SECRET=<long random value>
```

### 2. Let the request through the dashboard sign-in

Every dashboard address redirects to the sign-in page, so the Content Engine cannot call it. Exclude exactly one
address from the sign-in check, for `POST` only: `/api/hooks/content-engine`. The secret above is what protects it.
(The sign-in lives in the nginx configuration on the dashboard server, not in this repository.)

### 3. Content Engine server (`backend/server.js` and `backend/.env`)

Add to `backend/.env` (same secret as above):

```
CALENDAR_HOOK_URL=https://social.tritorc.com/api/hooks/content-engine
CALENDAR_HOOK_SECRET=<the same long random value>
```

Add this function in `backend/server.js`, right after the line
`const saveDB = () => wr('db.json', DB), saveSec = () => wr('secrets.json', SEC);`:

```js
/* Planning calendar hand-off: tell the social dashboard when a post is approved (and as it moves on).
   Does nothing unless CALENDAR_HOOK_URL and CALENDAR_HOOK_SECRET are set. Failures are logged, never block saving. */
async function notifyCalendar(idea) {
  const url = process.env.CALENDAR_HOOK_URL, key = process.env.CALENDAR_HOOK_SECRET;
  if (!url || !key || !['approved', 'production', 'published', 'measured'].includes(idea.status)) return;
  try {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-webhook-secret': key }, body: JSON.stringify({ id: idea.id, topic: idea.topic, dueDate: idea.dueDate || '', channels: idea.channels || [], status: idea.status }), signal: AbortSignal.timeout(10000) });
    if (!r.ok) console.log('calendar hook: the dashboard answered ' + r.status);
  } catch (e) { console.log('calendar hook: ' + e.message); }
}
```

Then, in the generic save handler near the end of the file (the `COLL.includes(m[1])` block), change the `POST` and
`PUT` lines so they call it:

```js
// before
if (M === 'POST') { const b = await readBody(req); b.id = b.id || crypto.randomBytes(4).toString('hex'); DB[c].push(b); saveDB(); return send(res, 200, b); }
if (M === 'PUT' && id) { const b = await readBody(req), i = DB[c].findIndex(x => x.id === id); if (i < 0) DB[c].push(b); else DB[c][i] = b; saveDB(); return send(res, 200, b); }

// after
if (M === 'POST') { const b = await readBody(req); b.id = b.id || crypto.randomBytes(4).toString('hex'); DB[c].push(b); saveDB(); if (c === 'ideas') notifyCalendar(b); return send(res, 200, b); }
if (M === 'PUT' && id) { const b = await readBody(req), i = DB[c].findIndex(x => x.id === id), was = i < 0 ? '' : DB[c][i].status; if (i < 0) DB[c].push(b); else DB[c][i] = b; saveDB(); if (c === 'ideas' && b.status !== was) notifyCalendar(b); return send(res, 200, b); }
```

Restart the Content Engine server.

## Check it

Approve a test post on the Pipeline board and open the planning calendar: a row for that post appears on its due date.
If nothing appears, the Content Engine server log shows a line starting `calendar hook:` with the reason
(`401` = the two secrets differ, `302` = the sign-in exception from step 2 is missing, `503` = the dashboard has no
`CONTENT_ENGINE_SECRET`).
