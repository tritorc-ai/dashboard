// Adds the planning-calendar hand-off to the Content Engine's server.js (see content-engine-calendar-hook.md).
// Usage: node content-engine-patch.js /opt/content-engine/server.js
// Safe to run twice; it checks the result with `node --check` before replacing the file and keeps the original next to it.
const fs = require("fs");
const cp = require("child_process");

const file = process.argv[2];
if (!file) throw new Error("Give the path of server.js");
const src = fs.readFileSync(file, "utf8");
if (src.includes("notifyCalendar")) {
  console.log("Already patched, nothing to do.");
  process.exit(0);
}

const HOOK = `
/* Planning calendar hand-off: tell the social dashboard when a post is approved (and as it moves on).
   Does nothing unless CALENDAR_HOOK_URL is set (CALENDAR_HOOK_SECRET is sent too when set). Failures are logged and never block saving. */
async function notifyCalendar(idea) {
  const url = process.env.CALENDAR_HOOK_URL, key = process.env.CALENDAR_HOOK_SECRET;
  if (url && ['approved', 'production', 'published', 'measured'].includes(idea.status)) {
    try {
      const r = await fetch(url, { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, key ? { 'x-webhook-secret': key } : {}), body: JSON.stringify({ id: idea.id, topic: idea.topic, dueDate: idea.dueDate || '', channels: idea.channels || [], status: idea.status }), signal: AbortSignal.timeout(10000) });
      if (r.ok === false) console.log('calendar hook: the dashboard answered ' + r.status);
    } catch (e) { console.log('calendar hook: ' + e.message); }
  }
}
`;

const lines = src.split("\n");
const find = (needle) => {
  const hits = lines.map((l, i) => (l.includes(needle) ? i : -1)).filter((i) => i >= 0);
  if (hits.length !== 1) throw new Error(`Expected exactly one line containing: ${needle} (found ${hits.length})`);
  return hits[0];
};

const iSave = find("const saveDB = () => wr('db.json', DB)");
const iPost = find("if (M === 'POST') { const b = await readBody(req); b.id = b.id");
const iPut = find("if (M === 'PUT' && id) { const b = await readBody(req), i = DB[c].findIndex(x => x.id === id);");

const tailOld = "saveDB(); return send(res, 200, b); }";
if (!lines[iPost].includes(tailOld) || !lines[iPut].includes(tailOld)) throw new Error("The save lines look different from what this patch expects");
lines[iPost] = lines[iPost].replace(tailOld, "saveDB(); if (c === 'ideas') notifyCalendar(b); return send(res, 200, b); }");
lines[iPut] = lines[iPut]
  .replace("findIndex(x => x.id === id);", "findIndex(x => x.id === id), was = i < 0 ? '' : DB[c][i].status;")
  .replace(tailOld, "saveDB(); if (c === 'ideas' && b.status !== was) notifyCalendar(b); return send(res, 200, b); }");
lines.splice(iSave + 1, 0, ...HOOK.split("\n"));

const out = lines.join("\n");
const tmp = file + ".new.js";
fs.writeFileSync(tmp, out);
try {
  cp.execFileSync(process.execPath, ["--check", tmp], { stdio: "pipe" });
} catch (e) {
  fs.unlinkSync(tmp);
  throw new Error("The patched file does not pass node --check, nothing was changed:\n" + String(e.stderr || e));
}
const backup = file + ".before-calendar-hook";
if (!fs.existsSync(backup)) fs.copyFileSync(file, backup);
fs.copyFileSync(tmp, file);
fs.unlinkSync(tmp);
console.log("Patched. Original kept as " + backup + ". Restart the service to use it.");
