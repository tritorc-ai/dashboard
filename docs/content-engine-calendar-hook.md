# Content Engine → planning calendar

When a post is approved in the Content Engine (Pipeline: Suggested → Approved) it is added to this dashboard's
planning calendar automatically. Moving it on to Production or Published updates the same calendar row's status.

Status: set up on 16 Dec 2026 and tested end to end (a post approved with the Pipeline Next button appeared in the calendar) (see "What was installed").

## How it works

1. The Content Engine server saves the post, then sends a small request to the dashboard:
   `POST https://social.tritorc.com/api/hooks/content-engine` with the body `{ id, topic, dueDate, channels, status }`.
2. nginx on the dashboard server lets exactly that address through the sign-in, for `POST` only and only from the
   Content Engine server's IP, and adds the secret header itself. The Content Engine does not hold a secret.
3. The dashboard (`src/app/api/hooks/content-engine/route.ts`) checks the secret and creates one planning-calendar row per post:
   - date = the post's due date (today when it has none), topic = the post's topic, status = Planned
   - platforms: LinkedIn, Instagram, Facebook, Video = YouTube, WhatsApp = WhatsApp channel (and any extra medium
     added on the calendar). Blog, Email, Google Ads and similar channels are not social platforms and are left out.
   - sending the same post again never adds a second row; later stages only move the status forward
     (Production = In design, Published = Published), so dates and topics edited in the calendar are kept.

## What was installed

- Dashboard server (`tritorc-seo`, `social.tritorc.com`): `CONTENT_ENGINE_SECRET` in `/etc/tritorc/social.env`, and a
  `location = /api/hooks/content-engine` block in the nginx site (script: `content-engine-server-setup.sh`, original
  config kept in `/root/tritorc-social.before-content-hook.*`).
- Content Engine server (`marketing-crm`, `content.tritorc.com`, `/opt/content-engine`): `server.js` patched with
  `notifyCalendar` (script: `content-engine-patch.js`, original kept as `server.js.before-calendar-hook`) and
  `CALENDAR_HOOK_URL=https://social.tritorc.com/api/hooks/content-engine` added to `/opt/content-engine/.env`.
  The same change is in the GitHub repo (`tritorc-ai/content-engine`, commit 6a3f750 on main), so a deploy from the repo keeps it.

## Moving to another server

- Dashboard: `sudo bash content-engine-server-setup.sh <public IP of the Content Engine server>`.
- Content Engine: `node content-engine-patch.js /path/to/server.js`, set `CALENDAR_HOOK_URL` in its `.env`, restart.
- When downloading these scripts on a server, use a commit link (`raw.githubusercontent.com/tritorc-ai/dashboard/<commit>/docs/...`),
  not `main`: GitHub caches `main` links for a few minutes and can hand out an older version.

## If nothing appears in the calendar

The Content Engine server log (`journalctl -u content-engine`) has a line starting `calendar hook:` with the reason:
`403` = the request did not come from the allowed IP, `302` = the nginx exception is missing, `401` = the secret nginx
adds does not match `CONTENT_ENGINE_SECRET`, `503` = the dashboard has no `CONTENT_ENGINE_SECRET`.
