// Builds ONE self-contained HTML file from the cached dataset (data/cache/snapshot.json).
//   node scripts/export-snapshot.mjs           -> uses the cache as is
//   node scripts/export-snapshot.mjs --fresh   -> first re-fetches live data from the running dashboard
// The result opens by double-click, needs no server, no internet and no login.
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const cache = path.join(root, "data", "cache", "snapshot.json");
const out = path.join(root, "snapshot", "Tritorc-Social-Snapshot.html");

if (process.argv.includes("--fresh")) {
  const base = process.env.DASHBOARD_URL || "http://localhost:3000";
  const res = await fetch(`${base}/api/dataset?refresh=1`);
  if (!res.ok) throw new Error(`Dashboard returned ${res.status}. Is it running on ${base}?`);
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache, Buffer.from(await res.arrayBuffer()));
}
if (!fs.existsSync(cache)) throw new Error("No cache yet. Run with --fresh while the dashboard is running.");

const ds = JSON.parse(fs.readFileSync(cache, "utf8"));
// keep only what the page shows
const data = {
  updatedAt: ds.updatedAt,
  accounts: ds.accounts,
  posts: ds.posts.map((p) => ({ i: p.id, pl: p.platform, a: p.accountId, u: p.url, d: p.publishedAt, c: (p.caption || "").slice(0, 220), f: p.format, im: p.impressions, r: p.reach, l: p.likes, co: p.comments, s: p.shares, sv: p.saves, cl: p.clicks, v: p.videoViews })),
  followers: ds.followers,
  web: ds.web,
  ads: ds.ads || [],
  adsCurrency: ds.adsCurrency || "INR",
  utm: ds.utmLinks || [],
};
const json = JSON.stringify(data).replace(/</g, "\\u003c");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, TEMPLATE().replace("__DATA__", () => json));
console.log(`Wrote ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB, data from ${ds.updatedAt})`);

function TEMPLATE() {
  return String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Tritorc Social Snapshot</title>
<style>
:root{--bg:#faf9f7;--sf:#fff;--ink:#171717;--mut:#6b6b66;--line:#e6e3dd;--brand:#d6312f;--good:#1a7f4b}
*{box-sizing:border-box}body{margin:0;font:14px/1.45 system-ui,Segoe UI,sans-serif;background:var(--bg);color:var(--ink)}
header{padding:20px 24px 0;display:flex;flex-wrap:wrap;gap:12px;align-items:end;justify-content:space-between}
h1{margin:0;font-size:20px}h1 span{color:var(--brand)}.sub{color:var(--mut);font-size:12px;margin-top:2px}
.bar{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
select,input{height:34px;border:1px solid var(--line);border-radius:8px;padding:0 10px;background:var(--sf);font:inherit}
nav{display:flex;gap:4px;padding:14px 24px 0;overflow:auto;border-bottom:1px solid var(--line)}
nav button{border:0;background:none;padding:9px 14px;font:inherit;color:var(--mut);cursor:pointer;border-bottom:2px solid transparent;white-space:nowrap}
nav button.on{color:var(--ink);border-color:var(--brand);font-weight:600}
main{padding:20px 24px 40px;max-width:1280px;margin:0 auto}
.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));margin-bottom:16px}
.tile,.card{background:var(--sf);border:1px solid var(--line);border-radius:12px;padding:14px}
.tile b{display:block;font-size:22px;margin-top:2px}.tile span{color:var(--mut);font-size:12px}
.card{margin-bottom:16px;overflow:auto}.card h3{margin:0 0 10px;font-size:14px}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:7px 9px;border-bottom:1px solid var(--line);text-align:right;white-space:nowrap}
th:first-child,td:first-child,.l{text-align:left}th{color:var(--mut);font-weight:500;cursor:pointer;user-select:none}
td.cap{max-width:380px;overflow:hidden;text-overflow:ellipsis;text-align:left}
a{color:var(--brand);text-decoration:none}a:hover{text-decoration:underline}
.pill{display:inline-block;padding:1px 8px;border-radius:99px;font-size:11px;color:#fff}
.note{color:var(--mut);font-size:12px;margin:6px 0}
svg{max-width:100%}.leg{display:flex;gap:12px;font-size:12px;color:var(--mut);margin-top:6px;flex-wrap:wrap}
.leg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px}
</style></head><body>
<header><div><h1><span>Tritorc</span> social snapshot</h1><div class="sub" id="stamp"></div></div>
<div class="bar"><label>Period <select id="per"><option value="30">Last 30 days</option><option value="90" selected>Last 90 days</option><option value="365">Last 12 months</option><option value="0">All data</option></select></label></div></header>
<nav id="nav"></nav><main id="main"></main>
<script id="d" type="application/json">__DATA__</script>
<script>
const D=JSON.parse(document.getElementById('d').textContent);
const COL={Instagram:'#c13584',LinkedIn:'#0a66c2',Facebook:'#1877f2',YouTube:'#e11d1d'};
const fmt=n=>n==null?'N/A':Math.round(n).toLocaleString('en-IN');
const pct=n=>n==null||!isFinite(n)?'N/A':(n*100).toFixed(1)+'%';
const money=n=>(D.adsCurrency==='INR'?'₹':'')+Math.round(n).toLocaleString('en-IN');
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const acc=Object.fromEntries(D.accounts.map(a=>[a.id,a]));
const asOf=new Date(D.updatedAt);const day=t=>String(t).slice(0,10);
document.getElementById('stamp').textContent='Data as of '+asOf.toLocaleString('en-IN')+' · offline copy, does not update';
const eng=p=>(p.l||0)+(p.co||0)+(p.s||0)+(p.sv||0);
const denom=p=>p.pl==='LinkedIn'?p.im:p.r;
function range(){const n=+document.getElementById('per').value;if(!n)return['0000-01-01','9999-12-31'];const f=new Date(asOf);f.setDate(f.getDate()-n);return[day(f.toISOString()),day(asOf.toISOString())]}
const inP=(date)=>{const[a,b]=range();const d=day(date);return d>=a&&d<=b};
const posts=()=>D.posts.filter(p=>inP(p.d));
function er(list){let e=0,r=0;list.forEach(p=>{const x=denom(p);if(x>0){e+=eng(p);r+=x}});return r?e/r:null}
function spark(vals,color,w=140,h=34){if(vals.length<2)return'';const mn=Math.min(...vals),mx=Math.max(...vals),sp=mx-mn||1;
 const pts=vals.map((v,i)=>(i/(vals.length-1)*w).toFixed(1)+','+(h-2-(v-mn)/sp*(h-4)).toFixed(1)).join(' ');
 return '<svg width="'+w+'" height="'+h+'"><polyline fill="none" stroke="'+color+'" stroke-width="2" points="'+pts+'"/></svg>'}
function sortable(id,cols,rows,limit){ // cols:[label,fn(row)->display,fn(row)->sortvalue]
 const st=sortable.s[id]||(sortable.s[id]={k:id==='posts'||id==='utm'?0:1,dir:-1});
 const sorted=[...rows].sort((a,b)=>{const x=cols[st.k][2](a),y=cols[st.k][2](b);return(x==null)-(y==null)||(x>y?1:x<y?-1:0)*st.dir});
 const head=cols.map((c,i)=>'<th onclick="sortBy(\''+id+'\','+i+')">'+c[0]+(st.k===i?(st.dir>0?' ▲':' ▼'):'')+'</th>').join('');
 const body=sorted.slice(0,limit||500).map(r=>'<tr>'+cols.map(c=>'<td'+(c[3]?' class="'+c[3]+'"':'')+'>'+c[1](r)+'</td>').join('')+'</tr>').join('');
 return '<table><thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table>'+(sorted.length>(limit||500)?'<div class="note">Showing '+(limit||500)+' of '+sorted.length+'. Use search or a shorter period.</div>':'')}
sortable.s={};window.sortBy=(id,i)=>{const s=sortable.s[id]||(sortable.s[id]={});s.dir=s.k===i?-s.dir:-1;s.k=i;render()};
const tag=pl=>'<span class="pill" style="background:'+COL[pl]+'">'+pl+'</span>';
const tile=(l,v)=>'<div class="tile"><span>'+l+'</span><b>'+v+'</b></div>';

const TABS={
Overview(){const P=posts(),pls=['Instagram','LinkedIn','Facebook','YouTube'];
 const rows=pls.map(pl=>{const l=P.filter(p=>p.pl===pl);return{pl,n:l.length,reach:l.reduce((s,p)=>s+(denom(p)||0),0),e:l.reduce((s,p)=>s+eng(p),0),er:er(l)}});
 const fl=id=>D.followers.filter(f=>f.accountId===id).sort((a,b)=>a.date<b.date?-1:1);
 const totalF=D.accounts.reduce((s,a)=>s+((fl(a.id).at(-1)||{}).followers||0),0);
 // monthly engagement chart
 const months={};D.posts.filter(p=>inP(p.d)).forEach(p=>{const m=day(p.d).slice(0,7);(months[m]=months[m]||{})[p.pl]=(months[m][p.pl]||0)+eng(p)});
 const ms=Object.keys(months).sort(),mx=Math.max(1,...ms.map(m=>Object.values(months[m]).reduce((a,b)=>a+b,0)));
 const W=Math.max(520,ms.length*56),H=190;let bars='';
 ms.forEach((m,i)=>{let y=H-24;pls.forEach(pl=>{const v=months[m][pl]||0,h=v/mx*(H-40);y-=h;bars+='<rect x="'+(i*56+10)+'" y="'+y+'" width="36" height="'+h+'" fill="'+COL[pl]+'"><title>'+m+' '+pl+': '+fmt(v)+'</title></rect>'});
  bars+='<text x="'+(i*56+28)+'" y="'+(H-8)+'" font-size="10" text-anchor="middle" fill="#6b6b66">'+m.slice(2)+'</text>'});
 return '<div class="grid">'+tile('Posts in period',fmt(P.length))+tile('Engagements',fmt(P.reduce((s,p)=>s+eng(p),0)))+tile('Engagement rate',pct(er(P)))+tile('Followers (all accounts, latest)',fmt(totalF))+'</div>'+
 '<div class="card"><h3>By platform</h3><table><thead><tr><th>Platform</th><th>Posts</th><th>Reach / impressions</th><th>Engagements</th><th>Engagement rate</th></tr></thead><tbody>'+rows.map(r=>'<tr><td>'+tag(r.pl)+'</td><td>'+fmt(r.n)+'</td><td>'+fmt(r.reach)+'</td><td>'+fmt(r.e)+'</td><td>'+pct(r.er)+'</td></tr>').join('')+'</tbody></table>'+
 '<div class="note">Engagements = likes + comments + shares + saves. Rate = engagements ÷ reach (impressions on LinkedIn). N/A means the platform does not report it.</div></div>'+
 '<div class="card"><h3>Engagements per month</h3>'+(ms.length?'<svg width="'+W+'" height="'+H+'">'+bars+'</svg><div class="leg">'+pls.map(p=>'<span><i style="background:'+COL[p]+'"></i>'+p+'</span>').join('')+'</div>':'<div class="note">No posts in this period.</div>')+'</div>'},
Accounts(){const a=D.accounts.map(x=>{const f=D.followers.filter(q=>q.accountId===x.id).sort((p,q)=>p.date<q.date?-1:1);const last=f.at(-1),inR=f.filter(q=>inP(q.date));const first=inR[0];
  const l=posts().filter(p=>p.a===x.id);return{x,f,last,gain:last&&first?last.followers-first.followers:null,n:l.length,e:l.reduce((s,p)=>s+eng(p),0),er:er(l)}});
 return '<div class="card"><table><thead><tr><th>Account</th><th>Platform</th><th>Followers</th><th>Change in period</th><th>Trend</th><th>Posts</th><th>Engagements</th><th>Rate</th></tr></thead><tbody>'+
 a.map(r=>'<tr><td><a href="'+esc(r.x.url||'#')+'" target="_blank">'+esc(r.x.name)+'</a></td><td>'+tag(r.x.platform)+'</td><td>'+fmt(r.last&&r.last.followers)+'</td><td>'+(r.gain==null?'N/A':(r.gain>=0?'+':'')+fmt(r.gain))+'</td><td>'+spark(r.f.filter(q=>inP(q.date)).map(q=>q.followers),COL[r.x.platform])+'</td><td>'+fmt(r.n)+'</td><td>'+fmt(r.e)+'</td><td>'+pct(r.er)+'</td></tr>').join('')+'</tbody></table>'+
 '<div class="note">LinkedIn follower history is estimated from today\'s total minus later daily gains; unfollows are not in LinkedIn\'s export.</div></div>'},
Posts(){const q=(document.getElementById('q')||{}).value||'',pf=(document.getElementById('pf')||{}).value||'';
 const rows=posts().filter(p=>(!pf||p.pl===pf)&&(!q||(p.c+' '+(acc[p.a]||{}).name).toLowerCase().includes(q.toLowerCase())));
 const cols=[['Date',p=>day(p.d),p=>p.d],['Platform',p=>tag(p.pl),p=>p.pl],['Post',p=>esc(p.c.replace(/\s+/g,' ')||'(no caption)')+(p.u&&p.u!=='#'?' <a href="'+esc(p.u)+'" target="_blank">open</a>':''),p=>p.c,'cap'],
  ['Reach / impr.',p=>fmt(denom(p)),p=>denom(p)],['Likes',p=>fmt(p.l),p=>p.l],['Comments',p=>fmt(p.co),p=>p.co],['Shares',p=>fmt(p.s),p=>p.s],['Saves',p=>fmt(p.sv),p=>p.sv],['Engagements',p=>fmt(eng(p)),eng],['Rate',p=>pct(denom(p)>0?eng(p)/denom(p):null),p=>denom(p)>0?eng(p)/denom(p):null]];
 return '<div class="bar" style="margin-bottom:12px"><input id="q" placeholder="Search captions" value="'+esc(q)+'" oninput="keep(\'q\')"><select id="pf" onchange="render()"><option value="">All platforms</option>'+['Instagram','LinkedIn','Facebook','YouTube'].map(p=>'<option'+(pf===p?' selected':'')+'>'+p+'</option>').join('')+'</select><span class="note">'+rows.length+' posts</span></div><div class="card">'+sortable('posts',cols,rows,300)+'</div>'},
Website(){const W=D.web.filter(r=>inP(r.date));if(!W.length)return'<div class="card note">No website data in this period.</div>';
 const sum=(l,k)=>l.reduce((s,r)=>s+(r[k]||0),0);const g=(k)=>{const m={};W.forEach(r=>{const key=k(r);(m[key]=m[key]||[]).push(r)});return Object.entries(m).map(([key,l])=>({key,s:sum(l,'sessions'),u:sum(l,'newUsers'),k:sum(l,'keyEvents')}))};
 const t=(id,label,rows)=>'<div class="card"><h3>'+label+'</h3>'+sortable(id,[[label.split(' by ')[1]||label,r=>esc(r.key),r=>r.key],['Sessions',r=>fmt(r.s),r=>r.s],['New users',r=>fmt(r.u),r=>r.u],['Key events',r=>fmt(r.k),r=>r.k]],rows,25)+'</div>';
 return '<div class="grid">'+tile('Sessions',fmt(sum(W,'sessions')))+tile('New users',fmt(sum(W,'newUsers')))+tile('Engaged sessions',fmt(sum(W,'engagedSessions')))+tile('Enquiries (key events)',fmt(sum(W,'keyEvents')))+'</div>'+
 t('src','Sessions by source / medium',g(r=>r.source+' / '+r.medium))+t('lp','Sessions by landing page',g(r=>r.landingPage))+
 '<div class="note">Google Analytics, last 90 days at most. Only social traffic is shown for enquiries.</div>'},
Ads(){const A=D.ads.filter(r=>inP(r.date));if(!A.length)return'<div class="card note">No Meta ads data in this period.</div>';
 const sum=(l,k)=>l.reduce((s,r)=>s+(r[k]||0),0);const m={};A.forEach(r=>(m[r.campaignName]=m[r.campaignName]||[]).push(r));
 const rows=Object.entries(m).map(([n,l])=>({n,sp:sum(l,'spend'),im:sum(l,'impressions'),cl:sum(l,'linkClicks'),le:sum(l,'leads')}));
 const ctr=(c,i)=>i?c/i:null;
 return '<div class="grid">'+tile('Spend',money(sum(A,'spend')))+tile('Impressions',fmt(sum(A,'impressions')))+tile('Link clicks',fmt(sum(A,'linkClicks')))+tile('Leads',fmt(sum(A,'leads')))+tile('Cost per lead',sum(A,'leads')?money(sum(A,'spend')/sum(A,'leads')):'N/A')+'</div>'+
 '<div class="card"><h3>By campaign</h3>'+sortable('ads',[['Campaign',r=>esc(r.n),r=>r.n],['Spend',r=>money(r.sp),r=>r.sp],['Impressions',r=>fmt(r.im),r=>r.im],['Link clicks',r=>fmt(r.cl),r=>r.cl],['CTR',r=>pct(ctr(r.cl,r.im)),r=>ctr(r.cl,r.im)],['Leads',r=>fmt(r.le),r=>r.le],['Cost / lead',r=>r.le?money(r.sp/r.le):'N/A',r=>r.le?r.sp/r.le:null]],rows)+'</div>'},
'UTM links'(){if(!D.utm.length)return'<div class="card note">No tagged links created yet.</div>';
 const rows=D.utm.map(l=>{const w=D.web.filter(r=>r.content===l.id);return{...l,v:w.reduce((s,r)=>s+r.sessions,0),e:w.reduce((s,r)=>s+(r.keyEvents||0),0)}});
 return '<div class="card">'+sortable('utm',[['Created',r=>day(r.createdAt),r=>r.createdAt],['Platform',r=>tag(r.platform),r=>r.platform],['Name',r=>esc(r.label),r=>r.label],['Tagged link',r=>'<a href="'+esc(r.taggedUrl)+'" target="_blank">'+esc(r.taggedUrl)+'</a>',r=>r.taggedUrl,'l'],['Visits',r=>fmt(r.v),r=>r.v],['Enquiries',r=>fmt(r.e),r=>r.e]],rows)+'</div>'}
};
let cur='Overview';const nav=document.getElementById('nav');
nav.innerHTML=Object.keys(TABS).map(k=>'<button data-k="'+k+'">'+k+'</button>').join('');
nav.onclick=e=>{const k=e.target.dataset&&e.target.dataset.k;if(k){cur=k;render()}};
document.getElementById('per').onchange=()=>render();
window.keep=id=>{const el=document.getElementById(id),pos=el.selectionStart;render();const n=document.getElementById(id);n.focus();n.setSelectionRange(pos,pos)};
function render(){[...nav.children].forEach(b=>b.classList.toggle('on',b.dataset.k===cur));document.getElementById('main').innerHTML=TABS[cur]()}
render();
</script></body></html>`;
}
