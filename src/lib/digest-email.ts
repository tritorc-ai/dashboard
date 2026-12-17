/** The Monday digest and the alert emails: simple table layout and inline styles, like the monthly report email. */
export interface DigestInput {
  /** e.g. "7–13 Dec 2026" */
  weekLabel: string;
  stats: { label: string; value: string; change: number | null }[];
  platforms: { name: string; posts: number; eng: string; note?: string }[];
  best: { caption: string; meta: string; eng: string; url: string } | null;
  quiet: string[];
  planned: { day: string; topic: string; platforms: string; status: string }[];
  missed: { day: string; topic: string; platforms: string }[];
  /** everything on the dashboard's Needs attention list about timing: delayed posts and content behind its target */
  delayed: { level: "bad" | "warn"; title: string; detail: string; href: string }[];
  festivals: { day: string; name: string; inPlan: boolean }[];
  todo: { text: string; href: string; cta: string }[];
  baseUrl: string;
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);
const safeUrl = (u: string) => (/^https?:\/\//i.test(u) ? u : "");
const cell = "padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;";
const h = (t: string) => `<h3 style="margin:22px 0 6px;font-size:14px;color:#111827">${esc(t)}</h3>`;
const muted = (t: string) => `<p style="margin:0;font-size:13px;color:#6b7280">${esc(t)}</p>`;
const link = (href: string, text: string) => `<a href="${esc(href)}" style="color:#c8102e;font-weight:600;text-decoration:none">${esc(text)}</a>`;

function change(v: number | null) {
  if (v == null) return `<span style="color:#6b7280">–</span>`;
  const up = v >= 0;
  return `<span style="color:${up ? "#15803d" : "#b91c1c"}">${up ? "▲" : "▼"} ${Math.abs(v).toFixed(v > -10 && v < 10 ? 1 : 0)}%</span>`;
}

function frame(title: string, sub: string, body: string, baseUrl: string, footer: string) {
  return `<!doctype html><html><body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827">
<div style="max-width:640px;margin:0 auto;padding:20px">
<div style="background:#ffffff;border-radius:10px;padding:22px;border-top:4px solid #c8102e">
<h2 style="margin:0 0 2px;font-size:18px">${esc(title)}</h2>
<div style="color:#6b7280;font-size:13px">${esc(sub)}</div>
${body}
<div style="margin-top:22px">${link(baseUrl, "Open the dashboard →")}</div>
<div style="margin-top:14px;color:#9ca3af;font-size:11px">${esc(footer)}</div>
</div></div></body></html>`;
}

export function digestEmailHtml(i: DigestInput): string {
  const stats = i.stats
    .map((k) => `<tr><td style="${cell}color:#374151">${esc(k.label)}</td><td style="${cell}text-align:right;font-weight:600">${esc(k.value)}</td><td style="${cell}text-align:right">${change(k.change)}</td></tr>`)
    .join("");
  const platforms = i.platforms
    .map(
      (p) =>
        `<tr><td style="${cell}">${esc(p.name)}</td><td style="${cell}text-align:right">${p.note ? `<span style="color:#6b7280">${esc(p.note)}</span>` : p.posts}</td><td style="${cell}text-align:right">${p.note ? "" : esc(p.eng)}</td></tr>`,
    )
    .join("");
  const best = i.best
    ? `${h("Best post last week")}<p style="margin:0;font-size:13px">${esc(i.best.caption.replace(/\s+/g, " ").slice(0, 200))}</p><p style="margin:4px 0 0;font-size:12px;color:#6b7280">${esc(i.best.meta)} · ${esc(i.best.eng)} engagements${safeUrl(i.best.url) ? ` · ${link(i.best.url, "View post")}` : ""}</p>`
    : "";
  const quiet = i.quiet.length ? `${h("Quiet platforms")}<ul style="margin:0;padding-left:18px;font-size:13px">${i.quiet.map((q) => `<li style="margin:0 0 4px">${esc(q)}</li>`).join("")}</ul>` : "";
  const planned = i.planned.length
    ? `<table style="width:100%;border-collapse:collapse">${i.planned
        .map((p) => `<tr><td style="${cell}white-space:nowrap;color:#374151">${esc(p.day)}</td><td style="${cell}">${esc(p.topic)}<br><span style="color:#6b7280;font-size:12px">${esc(p.platforms || "No platform yet")}</span></td><td style="${cell}text-align:right;color:#374151">${esc(p.status || "-")}</td></tr>`)
        .join("")}</table>`
    : muted("Nothing is planned for this week yet.");
  const missed = i.missed.length
    ? `${h("Planned last week, no post found")}<ul style="margin:0;padding-left:18px;font-size:13px">${i.missed.map((m) => `<li style="margin:0 0 4px">${esc(m.topic)} <span style="color:#6b7280">(${esc(m.platforms)}, ${esc(m.day)})</span></li>`).join("")}</ul>`
    : "";
  const delayed = i.delayed.length
    ? `${h("Delayed or behind schedule")}<table style="width:100%;border-collapse:collapse">${i.delayed
        .map((d) => `<tr><td style="${cell}width:10px;vertical-align:top"><span style="display:inline-block;width:8px;height:8px;margin-top:5px;border-radius:50%;background:${d.level === "bad" ? "#b91c1c" : "#d97706"}"></span></td><td style="${cell}"><b>${esc(d.title)}</b><br><span style="color:#4b5563">${esc(d.detail)}</span>${safeUrl(d.href) ? ` ${link(d.href, "Open")}` : ""}</td></tr>`)
        .join("")}</table>`
    : "";
  const festivals = i.festivals.length
    ? `${h("Festivals in the next two weeks")}<ul style="margin:0;padding-left:18px;font-size:13px">${i.festivals
        .map((f) => `<li style="margin:0 0 4px">${esc(f.name)} · ${esc(f.day)} <span style="color:${f.inPlan ? "#15803d" : "#b45309"}">${f.inPlan ? "in the planning calendar" : "not planned yet"}</span></li>`)
        .join("")}</ul>`
    : "";
  const todo = i.todo.length ? `${h("To do")}<ul style="margin:0;padding-left:18px;font-size:13px">${i.todo.map((t) => `<li style="margin:0 0 4px">${esc(t.text)} ${link(t.href, t.cta)}</li>`).join("")}</ul>` : "";
  const body = `${h("Last week")}<table style="width:100%;border-collapse:collapse">${stats}</table>
${platforms ? `<table style="width:100%;border-collapse:collapse;margin-top:10px"><tr style="color:#6b7280;font-size:11px;text-transform:uppercase"><td style="${cell}">Platform</td><td style="${cell}text-align:right">Posts</td><td style="${cell}text-align:right">Engagements</td></tr>${platforms}</table>` : ""}
${best}${quiet}${delayed}${h("Planned this week")}${planned}${missed}${festivals}${todo}`;
  return frame("TRITORC · Weekly digest", `${i.weekLabel} · change is versus the week before`, body, i.baseUrl, "Sent every Monday by the TRITORC social dashboard. Who gets it is set under Settings > Automations.");
}

export interface AlertEmailItem {
  level: "bad" | "warn";
  title: string;
  detail: string;
  href?: string;
}

export function alertEmailHtml(alerts: AlertEmailItem[], baseUrl: string, test = false): string {
  const items = alerts.length
    ? alerts
        .map(
          (a) => `<tr><td style="${cell}width:10px;vertical-align:top"><span style="display:inline-block;width:8px;height:8px;margin-top:5px;border-radius:50%;background:${a.level === "bad" ? "#b91c1c" : "#d97706"}"></span></td>
<td style="${cell}"><b>${esc(a.title)}</b><br><span style="color:#4b5563">${esc(a.detail)}</span>${a.href ? `<br>${link(baseUrl + a.href, "Open")}` : ""}</td></tr>`,
        )
        .join("")
    : `<tr><td style="${cell}color:#6b7280">Nothing needs attention right now.</td></tr>`;
  return frame(
    test ? "TRITORC · Alerts (test)" : "TRITORC · Needs attention",
    test ? "What the dashboard flags right now" : "New on the dashboard's “Needs attention” list",
    `<table style="width:100%;border-collapse:collapse;margin-top:14px">${items}</table>`,
    baseUrl,
    "Each alert is emailed once, when it first appears (9 am to 7 pm India time). Who gets it is set under Settings > Automations.",
  );
}
