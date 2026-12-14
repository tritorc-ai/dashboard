/** The monthly report as an email: simple table layout and inline styles, which every mail app renders. */
export interface ReportEmailInput {
  label: string;
  kpis: { label: string; value: string; change: number | null }[];
  platforms: { name: string; posts: string; eng: string; er: string; leads: string }[];
  top: { caption: string; meta: string; er: string }[];
  notes: { title: string; detail: string }[];
}

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);
const cell = "padding:6px 8px;border-bottom:1px solid #e5e7eb;font-size:13px;";

function change(v: number | null) {
  if (v == null) return `<span style="color:#6b7280">no comparison</span>`;
  const up = v >= 0;
  return `<span style="color:${up ? "#15803d" : "#b91c1c"}">${up ? "▲" : "▼"} ${Math.abs(v).toFixed(v > -10 && v < 10 ? 1 : 0)}%</span>`;
}

export function reportEmailHtml(i: ReportEmailInput): string {
  const kpis = i.kpis
    .map((k) => `<tr><td style="${cell}color:#374151">${esc(k.label)}</td><td style="${cell}text-align:right;font-weight:600">${esc(k.value)}</td><td style="${cell}text-align:right">${change(k.change)}</td></tr>`)
    .join("");
  const platforms = i.platforms
    .map((p) => `<tr><td style="${cell}">${esc(p.name)}</td><td style="${cell}text-align:right">${esc(p.posts)}</td><td style="${cell}text-align:right">${esc(p.eng)}</td><td style="${cell}text-align:right">${esc(p.er)}</td><td style="${cell}text-align:right">${esc(p.leads)}</td></tr>`)
    .join("");
  const top = i.top
    .map((t, n) => `<tr><td style="${cell}width:20px;color:#6b7280">${n + 1}</td><td style="${cell}">${esc(t.caption.slice(0, 160))}<br><span style="color:#6b7280;font-size:12px">${esc(t.meta)}</span></td><td style="${cell}text-align:right;font-weight:600">${esc(t.er)}</td></tr>`)
    .join("");
  const notes = i.notes.map((n) => `<li style="margin:0 0 6px"><b>${esc(n.title)}.</b> <span style="color:#4b5563">${esc(n.detail)}</span></li>`).join("");
  const h = (t: string) => `<h3 style="margin:22px 0 6px;font-size:14px;color:#111827">${esc(t)}</h3>`;
  return `<!doctype html><html><body style="margin:0;background:#f3f4f6;font-family:Arial,Helvetica,sans-serif;color:#111827">
<div style="max-width:640px;margin:0 auto;padding:20px">
<div style="background:#ffffff;border-radius:10px;padding:22px">
<h2 style="margin:0 0 2px;font-size:18px">TRITORC · Social media report</h2>
<div style="color:#6b7280;font-size:13px">${esc(i.label)} · change is versus the previous month</div>
${h("At a glance")}
<table style="width:100%;border-collapse:collapse">${kpis}</table>
${platforms ? `${h("By platform")}<table style="width:100%;border-collapse:collapse"><tr style="color:#6b7280;font-size:11px;text-transform:uppercase"><td style="${cell}">Platform</td><td style="${cell}text-align:right">Posts</td><td style="${cell}text-align:right">Engagements</td><td style="${cell}text-align:right">Eng. rate</td><td style="${cell}text-align:right">Leads</td></tr>${platforms}</table>` : ""}
${top ? `${h("Top posts of the month")}<table style="width:100%;border-collapse:collapse">${top}</table>` : ""}
${notes ? `${h("Notes")}<ul style="margin:0;padding-left:18px;font-size:13px">${notes}</ul>` : ""}
<div style="margin-top:20px;color:#9ca3af;font-size:11px">Sent from the TRITORC marketing dashboard.</div>
</div></div></body></html>`;
}
