// igor-ordini-card — registro ordini Amazon (wizard 11 passi, riepilogo, elimina, carica foto)
// API: GET ordini_amazon/lista, POST ordini_amazon/salva, POST ordini_amazon/elimina,
//      GET/POST ordini_amazon/impostazioni
(() => {
  const VERSIONE = '1.0.4';
  const calcRimb = (prezzo, costo, pct) => { const p = toNum(prezzo), c = toNum(costo); if (p != null && c != null) return String(r2(p - c)).replace('.', ','); if (p != null && pct != null) return String(r2(p * pct / 100)).replace('.', ','); return null; };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseYmd = s => { const p = String(s).slice(0, 10).split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
  const addDays = (s, n) => { const d = parseYmd(s); d.setDate(d.getDate() + n); return ymd(d); };
  const addBizDays = (s, n) => { const d = parseYmd(s); let k = 0; while (k < n) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) k++; } return ymd(d); };
  const diffDays = (a, b) => Math.round((parseYmd(b) - parseYmd(a)) / 86400000);
  const toNum = v => { const x = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isNaN(x) ? null : x; };
  const r2 = n => Math.round(n * 100) / 100;
  const fEur = v => v == null || v === '' || isNaN(v) ? '–' : Number(v).toLocaleString('it-IT', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 });
  const fDate = s => s ? parseYmd(s).toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' }) : '–';
  const oggiYmd = () => ymd(new Date());

  const STATI_ORD = ['Spedito', 'Da recensire', 'Recensione scritta', 'Attesa Rimborso', 'Rimborsato'];
  const STATI_EXTRA = ['Reso', 'Sollecito'];
  const STC = { 'Spedito': '#38bdf8', 'Da recensire': '#fb923c', 'Recensione scritta': '#2dd4bf', 'Attesa Rimborso': '#facc15', 'Rimborsato': '#34d399', 'Sollecito': '#f87171', 'Reso': '#a78bfa' };
  const SEQ = STATI_ORD;

  const TIPI_PCT = ['Review 100%', 'Review 90%', 'Review 80%', 'Review 70%', 'Review 60%'];
  const TIPI_ALTRI = ['Acquisto', 'Rating', 'Review x%'];
  const TIPO_COL = { 'Review 100%': '#22d3ee', 'Review 90%': '#a3e635', 'Review 80%': '#a78bfa', 'Review 70%': '#f472b6', 'Review 60%': '#fbbf24', 'Acquisto': '#60a5fa', 'Rating': '#fb7185', 'Review x%': '#2dd4bf' };
  const tipoSenzaPct = t => TIPI_ALTRI.includes(t);

  const PROFILI = ['Ivano83C', 'Mariana', 'Natalia', 'Zina'];
  const PROF_COL = { 'Ivano83C': '#eab308', 'Mariana': '#86efac', 'Natalia': '#d946ef', 'Zina': '#fca5a5' };
  const CANALI = ['@testiamazonitabot', '@crisbugia'];

  const ORD_RE = /^\d{3}-\d{7}-\d{7}$/;
  const ASIN_RE = /^[A-Z0-9]{10}$/;
  const DEFAULT_SET = { giorni_recensione: 6, giorni_rimborso_lavorativi: 7 };

  const maskOrdine = v => {
    const d = String(v || '').replace(/\D/g, '').slice(0, 17);
    const a = d.slice(0, 3), b = d.slice(3, 10), c = d.slice(10, 17);
    return [a, b, c].filter((x, i) => x.length || (i === 0 && d.length)).reduce((acc, x, i) => acc + (i ? '-' : '') + x, '');
  };
  const asinDaLink = s => {
    const m = /\/(?:dp|gp\/product|product|gp\/aw\/d)\/([A-Z0-9]{10})(?:[\/?#]|$)/i.exec(String(s || ''));
    return m ? m[1].toUpperCase() : null;
  };
  const asinDaInput = s => asinDaLink(s) || String(s || '').trim().toUpperCase();

  // Da recensire = giorni di calendario; Attesa Rimborso = giorni lavorativi
  const scadenza = (x, cfg) => {
    if (!x.ultima) return null;
    const per = toNum(x.avvisoGg);
    if (x.stato === 'Da recensire') {
      const g = per != null ? per : cfg.giorni_recensione;
      return { data: addDays(x.ultima, g), giorni: g, tipo: 'cal' };
    }
    if (x.stato === 'Attesa Rimborso') {
      const g = per != null ? per : cfg.giorni_rimborso_lavorativi;
      return { data: addBizDays(x.ultima, g), giorni: g, tipo: 'lav' };
    }
    return null;
  };
  // giorni lavorativi tra a (escluso) e b (incluso)
  const bizBetween = (a, b) => { let n = 0; const d = parseYmd(a), end = parseYmd(b); while (d < end) { d.setDate(d.getDate() + 1); if (d.getDay() !== 0 && d.getDay() !== 6) n++; } return n; };
  const scaduto = (x, cfg) => { const s = scadenza(x, cfg); return !!s && diffDays(s.data, oggiYmd()) >= 0; };

  // Wizard: 11 passi come nelle schermate
  const STEPS = [
    { k: 'data', l: 'Data dell\'ordine', t: 'date' },
    { k: 'venditore', l: 'Venditore', t: 'text' },
    { k: 'ordine', l: 'Numero ordine', t: 'ordine', hint: 'Formato Amazon: 3 cifre - 7 cifre - 7 cifre' },
    { k: 'articolo', l: 'Articolo', t: 'text' },
    { k: 'asin', l: 'ASIN o link articolo', t: 'asin', hint: 'Incolla il link: il codice ASIN viene estratto da solo' },
    { k: 'tipo', l: 'Tipologia', t: 'tipo', hint: 'Con una percentuale il rimborso si calcola da solo' },
    { k: 'prezzo', l: 'Prezzo e rimborso', t: 'prezzo' },
    { k: 'avvisoGg', l: 'Avviso dopo quanti giorni', t: 'num', hint: 'Vale solo per lo stato Da recensire. Precompilato con il default ⚙️' },
    { k: 'profilo', l: 'Profilo', t: 'profilo' },
    { k: 'stato', l: 'Stato', t: 'stato' },
    { k: 'note', l: 'Note', t: 'note', o: true },
  ];
  const LABELS = { data: 'Data', venditore: 'Venditore', ordine: 'N. ordine', articolo: 'Articolo', asin: 'ASIN', tipo: 'Tipologia', prezzo: 'Prezzo intero', costo: 'Costo a carico mio', rimborso: 'Rimborso', tasse: 'Tasse PayPal coperte', avvisoGg: 'Avviso gg', amazon: 'Amazon', telegram: 'Telegram', paypal: 'PayPal', stato: 'Stato', ultima: 'Ultima data', note: 'Note', canale: 'Canale', recensione: 'Link recensione', foto: 'Foto' };

  const ICO_A = '<svg width="34" height="34" viewBox="0 0 34 34"><rect width="34" height="34" rx="10" fill="#2a2f3a"/><text x="17" y="21" text-anchor="middle" font-family="Arial" font-size="17" font-weight="700" fill="#fff">a</text><path d="M8 25 Q17 30 26 25" stroke="#fb923c" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg>';
  const ICO_T = '<svg width="34" height="34" viewBox="0 0 34 34"><circle cx="17" cy="17" r="17" fill="#38bdf8"/><path d="M8 16 L25 9 L22 25 L16 21 L13 24 L13 19 L21 12 L12 18 Z" fill="#fff"/></svg>';
  const ICO_P = '<svg width="34" height="34" viewBox="0 0 34 34"><rect width="34" height="34" rx="10" fill="#1e3a8a"/><text x="17" y="24" text-anchor="middle" font-family="Arial" font-size="20" font-weight="900" font-style="italic" fill="#60a5fa">P</text></svg>';
  const CSS = `
:host{display:block}
*{box-sizing:border-box}
ha-card{position:relative;overflow:visible;background:radial-gradient(120% 80% at 0% 0%,#3a2a10 0%,rgba(58,42,16,0) 60%),linear-gradient(165deg,#10243b 0%,#0a1a2e 55%,#07121f 100%);border:1px solid rgba(148,190,230,.12);color:#e8f1fb;border-radius:22px}
ha-card::before{content:'';position:absolute;left:0;right:0;top:0;height:3px;background:linear-gradient(90deg,#fb923c,#fbbf24 45%,#38bdf8);opacity:.9}
.w{padding:14px}
.head{display:flex;align-items:center;gap:8px;margin-bottom:12px}
.logo{width:42px;height:42px;flex:none;border-radius:14px;background:linear-gradient(145deg,rgba(251,146,60,.28),rgba(251,146,60,.08));border:1px solid rgba(251,146,60,.35);display:flex;align-items:center;justify-content:center;color:#fb923c;--mdc-icon-size:24px}
.title{font-size:17px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;flex:1;min-width:0;color:#f3f9ff}
button{font-family:inherit;cursor:pointer}
.ico{border:0;background:rgba(255,255,255,.07);color:#cfe0f5;width:38px;height:38px;flex:none;border-radius:12px;display:flex;align-items:center;justify-content:center;--mdc-icon-size:20px}
.add{border:0;border-radius:12px;padding:10px 12px;font-weight:800;font-size:14px;background:linear-gradient(135deg,#fb923c,#fbbf24);color:#1b1206;display:flex;align-items:center;gap:6px;--mdc-icon-size:18px;flex:none;white-space:nowrap}
.search{width:100%;font:inherit;font-size:14px;padding:11px 14px;border-radius:14px;border:1px solid rgba(143,195,230,.25);background:rgba(0,0,0,.25);color:#e8f1fb;outline:none;margin-bottom:10px}
.search:focus{border-color:#fb923c}
.alerts{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}
.alert{border-radius:14px;padding:10px 12px;font-size:13px;font-weight:700;line-height:1.4;background:rgba(248,113,113,.12);border:1px solid rgba(248,113,113,.45);color:#fecaca}
.alert.rimb{background:rgba(250,204,21,.1);border-color:rgba(250,204,21,.45);color:#fde68a}
.fdd{position:relative;margin-bottom:10px;z-index:50}
.fbtn{width:100%;text-align:left;border:1px solid rgba(143,195,230,.25);background:rgba(0,0,0,.25);color:#e8f1fb;border-radius:14px;padding:11px 14px;font:inherit;font-size:13px;font-weight:700}
.fbtn .car{float:right;color:#93a9c4}
.fmenu{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:50;background:#0f2238;border:1px solid rgba(143,195,230,.25);border-radius:14px;padding:6px;display:grid;grid-template-columns:1fr 1fr;gap:4px;box-shadow:0 10px 30px rgba(0,0,0,.6);max-height:260px;overflow:auto}
.fopt{display:flex;align-items:center;gap:6px;border:0;background:transparent;color:#e8f1fb;padding:8px 8px;border-radius:10px;font:inherit;font-size:12px;font-weight:700;text-align:left;min-width:0;white-space:nowrap}
.fopt i{width:12px;height:12px;border-radius:50%;border:2px solid var(--c);flex:none}
.fopt.on{background:color-mix(in srgb,var(--c) 18%,transparent)}
.fopt.on i{background:var(--c)}
.fopt small{margin-left:auto;color:#93a9c4;font-weight:600}
.chips{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin-bottom:10px}
.chips::-webkit-scrollbar{display:none}
.chip{flex:none;border:1px solid rgba(143,195,230,.3);background:rgba(255,255,255,.05);color:#cfe0f5;border-radius:999px;padding:7px 14px;font-size:13px;font-weight:700}
.chip.on{background:#fb923c;border-color:#fb923c;color:#1b1206}
.row{display:flex;flex-direction:column;gap:8px;padding:12px 12px 12px 14px;margin:0 0 10px;border-radius:16px;background:linear-gradient(165deg,rgba(255,255,255,.05),rgba(255,255,255,.02));border:1px solid rgba(148,190,230,.12);border-left:4px solid var(--c);cursor:pointer}
.rtop{display:flex;align-items:center;justify-content:space-between;gap:8px}
.rleft{display:flex;align-items:center;gap:8px;min-width:0;flex:1}
.pbadge{flex:none;font-size:12px;font-weight:800;color:#1b1206;padding:4px 10px;border-radius:999px}
.art{font-weight:800;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#f3f9ff}
.pz2{flex:none;font-weight:800;font-size:16px;color:#f3f9ff}
.rmid{display:flex;gap:6px}
.tpill{font-size:12px;font-weight:800;padding:4px 12px;border-radius:999px;color:#06202a}
.rbot{display:flex;align-items:center;gap:8px;justify-content:flex-end}
.info{width:30px;height:30px;border-radius:50%;background:rgba(255,255,255,.07);border:1px solid rgba(148,190,230,.2);display:flex;align-items:center;justify-content:center;font-size:13px;color:#cfe0f5;font-style:italic;font-weight:700;margin-right:auto}
.upd{font-size:12px;color:#93a9c4;margin-right:6px}
.row .st{font-size:12px;padding:5px 12px}
.nr{flex:none;min-width:44px;text-align:center;font-weight:800;font-size:13px;color:#fbbf24;background:rgba(251,191,36,.1);border-radius:10px;padding:6px 4px}
.mid{flex:1;min-width:0}
.sub{font-size:12px;color:#93a9c4;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rt{flex:none;text-align:right}
.st{display:inline-block;font-size:11px;font-weight:800;padding:3px 9px;border-radius:999px;color:var(--c);background:color-mix(in srgb,var(--c) 16%,transparent);border:1px solid color-mix(in srgb,var(--c) 45%,transparent);white-space:nowrap}
.st.blink,.cd.blink{animation:blink 1s steps(2,start) infinite}
@keyframes blink{to{visibility:hidden}}
.pz{font-size:12px;color:#cfe0f5;margin-top:4px}
.tot{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-top:10px}
.tot div{border-radius:12px;padding:8px 10px;background:rgba(255,255,255,.05);border:1px solid rgba(148,190,230,.12);min-width:0}
.tot small{display:block;font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#93a9c4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tot b{font-size:15px;white-space:nowrap}
.more{width:100%;margin-top:6px;border:1px dashed rgba(148,190,230,.3);background:none;color:#93a9c4;border-radius:12px;padding:8px;font-size:13px}
.msg{padding:14px;border-radius:14px;background:rgba(248,113,113,.1);border:1px solid rgba(248,113,113,.35);font-size:13px;line-height:1.5}
.empty{padding:18px 6px;text-align:center;color:#93a9c4;font-size:14px}

.ov{position:fixed;inset:0;z-index:99;background:rgba(3,10,20,.72);backdrop-filter:blur(4px);display:flex;align-items:flex-start;justify-content:center;padding:env(safe-area-inset-top,0) 0 0}
@media(min-width:600px){.ov{align-items:center}}
.dlg{width:100%;max-width:460px;max-height:92vh;overflow:auto;background:linear-gradient(165deg,#12304d,#0a1a2e);border:1px solid rgba(148,190,230,.2);border-radius:0 0 24px 24px;padding:18px 18px 22px;color:#e8f1fb;box-shadow:0 10px 50px rgba(0,0,0,.5)}
@media(min-width:600px){.dlg{border-radius:24px}}
.top{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#93a9c4;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.x{border:0;background:rgba(255,255,255,.08);color:#cfe0f5;width:34px;height:34px;border-radius:50%;font-size:16px}
.bar{height:5px;border-radius:9px;background:rgba(255,255,255,.1);margin:10px 0 18px;overflow:hidden}
.bar i{display:block;height:100%;background:linear-gradient(90deg,#fb923c,#fbbf24);border-radius:9px;transition:width .25s}
.q{font-size:22px;font-weight:800;margin-bottom:12px}
.lbl{font-size:13px;color:#93a9c4;font-weight:700;margin:12px 0 6px}
.inp{width:100%;font:inherit;font-size:18px;padding:13px 14px;border-radius:14px;border:1.5px solid rgba(143,195,230,.35);background:rgba(0,0,0,.28);color:#fff;outline:none}
.inp:focus{border-color:#fb923c}
textarea.inp{min-height:90px;font-size:15px;resize:vertical}
.hint{font-size:12px;color:#93a9c4;margin-top:8px}
.err{font-size:13px;color:#fca5a5;margin-top:8px;font-weight:700}
.sug{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.btns{display:flex;gap:10px;margin-top:20px}
.btn{flex:1;border:0;border-radius:14px;padding:14px;font-weight:800;font-size:15px}
.btn.g{background:rgba(255,255,255,.09);color:#cfe0f5;flex:0 0 auto;padding:14px 18px}
.btn.p{background:linear-gradient(135deg,#fb923c,#fbbf24);color:#1b1206}
.sum{border-radius:14px;background:rgba(0,0,0,.25);padding:4px 12px}
.sum div{display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px solid rgba(148,190,230,.08);font-size:14px}
.sum div:last-child{border:0}
.sum span{color:#93a9c4;flex:none}
.sum b{text-align:right;word-break:break-all}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.pair label{font-size:13px;color:#93a9c4;font-weight:700;display:block;margin-bottom:6px}
.tog{display:flex;gap:8px}
.tog button{flex:1;border:1px solid rgba(143,195,230,.3);background:rgba(255,255,255,.05);color:#cfe0f5;border-radius:14px;padding:12px;font-weight:800;font-size:15px}
.tog button.on{background:#fb923c;border-color:#fb923c;color:#1b1206}
.pills{display:flex;flex-wrap:wrap;gap:8px}
.pill{border:1px solid rgba(255,255,255,.15);border-radius:999px;padding:9px 14px;font-weight:800;font-size:14px;color:#1b1206;background:#2a3a52;opacity:.55;cursor:pointer}
.pill.on{opacity:1;box-shadow:0 0 0 2px #e8f1fb inset}
.pill.plain{background:#2a3a52;color:#cfe0f5}
.pill.plain.on{background:#fb923c;color:#1b1206}
.grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.grid2 .pill{width:100%;text-align:center;border-radius:16px;padding:14px}
.plat{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:10px}
.plat div{display:flex;flex-direction:column;align-items:center;gap:6px;font-size:12px;font-weight:700}
.ico2{width:34px;height:34px;border-radius:10px;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:17px}
.wrapsel{font-size:13px;color:#93a9c4;margin:8px 0}
.okw{text-align:center;padding:10px 0 4px}
.ck{width:84px;height:84px;margin:6px auto 14px;border-radius:50%;background:rgba(52,211,153,.15);border:2px solid #34d399;display:flex;align-items:center;justify-content:center;color:#34d399;--mdc-icon-size:46px;animation:pop .4s cubic-bezier(.2,1.6,.4,1)}
@keyframes pop{from{transform:scale(.3);opacity:0}to{transform:scale(1);opacity:1}}
.okw h2{margin:0 0 6px;font-size:22px}
.okw p{margin:0;color:#b6c8de;font-size:14px;line-height:1.5}
.sett{display:flex;flex-direction:column;gap:12px}
.sett label{font-size:13px;color:#cfe0f5;font-weight:700}
.sett small{display:block;font-size:12px;color:#93a9c4;font-weight:400;margin-top:2px}
.sett .inp{font-size:16px;padding:11px 12px}
.dcard{border-left:4px solid var(--c);background:rgba(255,255,255,.04);border-radius:16px;padding:12px;margin-bottom:12px}
.dtile{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px}
.dtile div{border:1px solid rgba(148,190,230,.18);border-radius:14px;padding:8px}
.dtile small{display:block;font-size:10px;font-weight:700;letter-spacing:.5px;color:#93a9c4}
.dtile b{font-size:15px}
.link{color:#60a5fa;text-decoration:underline;font-weight:700;word-break:break-all}
.dnext{width:100%;height:50px;border:0;border-radius:14px;background:#6ed3a0;color:#0f1b2e;font-weight:800;font-size:15px;margin-bottom:10px}
.dbtn{display:flex;gap:10px;margin-top:10px}
.dbtn button{flex:1;height:48px;border-radius:14px;border:0;font-weight:800;font-size:15px}
.dbtn .g{background:#1e293b;color:#cbd5e1;flex:0 0 auto;padding:0 18px}
.dbtn .p{background:linear-gradient(90deg,#f0a050,#f5c44e);color:#1c1408}
.dbtn .d{background:rgba(248,113,113,.14);color:#fca5a5;border:1px solid rgba(248,113,113,.4)}
.cd{font-size:12px;font-weight:800;padding:4px 10px;border-radius:999px;color:var(--c);border:1px solid color-mix(in srgb,var(--c) 45%,transparent);background:color-mix(in srgb,var(--c) 14%,transparent);white-space:nowrap}
@media(max-width:420px){.tot b{font-size:13px}.add{padding:10px}.add span{display:none}}
.ov.full{align-items:stretch;justify-content:stretch;padding:0;backdrop-filter:none;background:#0a1a2e}
.full-dlg{max-width:none;width:100%;height:100%;max-height:none;border-radius:0;overflow:hidden;display:flex;flex-direction:column;padding:14px 14px 10px;box-shadow:none;border:0}
.full-dlg .sum{flex:1;overflow:auto;min-height:0}
.prog{margin-bottom:4px}
.progn{display:inline-block;font-size:13px;font-weight:800;color:#fbbf24;background:rgba(251,191,36,.12);border:1px solid rgba(251,191,36,.35);border-radius:10px;padding:3px 10px}
.recbtn{display:block;text-align:center;text-decoration:none;background:#2dd4bf;color:#06202a;font-weight:800;font-size:14px;border-radius:14px;padding:12px;margin:8px 0}
.full-dlg .dbtn{margin-top:8px}
.rplats{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:8px 0 10px}
.rplat{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:11px;font-weight:700;color:#cfe0f5}
.rpb{font-size:12px;font-weight:800;color:#1b1206;padding:4px 10px;border-radius:999px;width:100%;text-align:center}
.tbl{overflow-x:auto;-webkit-overflow-scrolling:touch}
.thead,.trow{display:grid;grid-template-columns:max-content max-content max-content minmax(140px,1fr) minmax(80px,max-content) max-content max-content max-content max-content max-content max-content max-content max-content max-content;align-items:center;gap:12px;min-width:0;width:100%}
.thead{padding:6px 12px 6px 16px;font-size:10px;font-weight:800;letter-spacing:.8px;text-transform:uppercase;color:#7f95b2}
.thead .r,.trow .r{text-align:right;justify-self:end}
.thead .sort{cursor:pointer;user-select:none}
.thead .sort:hover{color:#e6f0fb}
.trow.alt{background:rgba(96,165,250,.09)}
.trow .asinl{color:#60a5fa;text-decoration:none;font-weight:600}
.trow .asinl:hover{text-decoration:underline}
@media (max-width:720px){.thead{display:none}.tbl{overflow-x:visible}.trow{display:flex;flex-wrap:wrap;gap:6px 12px;padding:10px 12px}.trow .c{white-space:normal;overflow:visible;text-overflow:clip}.trow .art{flex-basis:100%;font-size:15px;white-space:normal}.trow .ven{flex:1 1 auto}.trow .c.r{margin-left:auto}}
.trow{padding:6px 12px 6px 16px;margin:0 0 6px;border-radius:12px;background:linear-gradient(165deg,rgba(255,255,255,.05),rgba(255,255,255,.02));border:1px solid rgba(148,190,230,.12);border-left:4px solid var(--c);cursor:pointer;font-size:13px;color:#e6f0fb}
.trow:hover{background:rgba(255,255,255,.07)}
.trow .c{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.trow .nr{font-weight:800;color:#fbbf24}
.trow .art{font-weight:700;color:#f3f9ff}
.trow .ven{font-weight:700;color:#f472b6}
.trow .ord,.trow .asin{color:#60a5fa;font-weight:600}
.trow .pz{font-weight:800;color:#f3f9ff}
.trow .rb{color:#93a9c4}
.trow .agg,.trow .avv{color:#93a9c4;font-size:12px}
.trow .tpill{font-size:11px;font-weight:800;padding:3px 10px;border-radius:999px;color:#06202a}
.trow .pbadge{font-size:11px;font-weight:800;color:#1b1206;padding:3px 9px;border-radius:999px}
.trow .st{font-size:11px;padding:3px 9px}
.trow .avv .cd{font-size:11px;padding:2px 8px}
.rbtn{display:inline-block;font-size:12px;font-weight:800;color:#e6f0fb;padding:4px 10px;border-radius:10px;border:1px solid rgba(148,190,230,.3);background:rgba(255,255,255,.05);white-space:nowrap}
.ver{font-size:11px;color:#7f95b2;margin-top:2px}
`;

  class IgorOrdiniCard extends HTMLElement {
    constructor() {
      super();
      this._r = this.attachShadow({ mode: 'open' });
      let _f = []; try { _f = JSON.parse(localStorage.getItem('ordini_amazon_filtri') || '[]') || []; } catch (e) { _f = []; }
      this._s = { items: [], ready: false, err: '', filters: _f, limit: 15, q: '', sort: null, cfg: Object.assign({}, DEFAULT_SET) };
      this._w = null; this._ok = null; this._set = null; this._rec = null; this._foto = null; this._confirmDel = null; this._busy = false;
      this._r.addEventListener('click', e => this._click(e));
      this._r.addEventListener('input', e => this._onInput(e));
      this._tk = setInterval(() => { if (this._s.ready && !this._w && !this._ok && !this._set && this._foto == null && this._rec == null) this._render(); }, 3600000);
    }
    setConfig(c) { this._c = Object.assign({ title: 'Ordini Amazon' }, c || {}); this._render(); }
    getCardSize() { return 6; }
    static getStubConfig() { return {}; }
    set hass(h) { const first = !this._hass; this._hass = h; if (first) this._load(); }

    async _load() {
      if (!this._hass) return;
      try {
        const [d, cfg] = await Promise.all([
          this._hass.callApi('GET', 'ordini_amazon/lista'),
          this._hass.callApi('GET', 'ordini_amazon/impostazioni').catch(() => null),
        ]);
        const out = (d && d.ordini ? d.ordini : []).slice();
        out.sort((a, b) => (b.nr || 0) - (a.nr || 0));
        this._s.items = out;
        if (cfg) this._s.cfg = Object.assign({}, DEFAULT_SET, cfg);
        this._s.ready = true; this._s.err = '';
      } catch (e) {
        this._s.err = 'Impossibile leggere gli ordini: ' + ((e && e.message) || e);
      }
      this._render();
    }

    _sugsVenditori() {
      const cnt = new Map();
      this._s.items.forEach(x => { if (x.venditore) cnt.set(x.venditore, (cnt.get(x.venditore) || 0) + 1); });
      return [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(a => a[0]).slice(0, 8);
    }

    _onInput(e) {
      const t = e.target;
      if (!t) return;
      if (t.classList && t.classList.contains('search')) { this._s.q = t.value; this._s.limit = 15; this._renderList(); return; }
      if (!this._w) return;
      if (t.dataset && t.dataset.k === 'ordine') {
        const m = maskOrdine(t.value);
        if (m !== t.value) t.value = m;
      }
      if (t.dataset && t.dataset.k === 'costo') this._syncRimb();
      if (t.dataset && t.dataset.k === 'prezzo') this._syncRimb();
    }
    // rimborso = prezzo * percentuale della tipologia; se c'è il costo a carico non sovrascrivo
    _syncRimb() {
      const pz = this._r.querySelector('[data-k="prezzo"]');
      const cs = this._r.querySelector('[data-k="costo"]');
      const rb = this._r.querySelector('[data-k="rimborso"]');
      if (!pz || !rb) return;
      if (cs && cs.value.trim() !== '') { const r = calcRimb(pz.value, cs.value, null); if (r != null) rb.value = r; return; }
      const pct = this._pct(this._w.v.tipo);
      const p = toNum(pz.value);
      if (p != null && pct != null) rb.value = String(r2(p * pct / 100)).replace('.', ',');
    }
    _pct(tipo) { const m = /(\d+(?:[.,]\d+)?)\s*%/.exec(tipo || ''); return m ? toNum(m[1]) : null; }

    _click(e) {
      const t = e.target.closest && e.target.closest('[data-a]');
      if (!t) return;
      const a = t.dataset.a, v = t.dataset.v || '';
      if (a === 'new') { this._w = { i: 0, v: { stato: 'Spedito' }, err: '' }; this._ok = null; this._render(); }
      else if (a === 'close') this._closeAll();
      else if (a === 'back') { this._keepStep(); if (this._w.i > 0) { this._w.i--; this._w.err = ''; this._render(); } }
      else if (a === 'next') this._next();
      else if (a === 'save') this._save();
      else if (a === 'pick' || a === 'tog') {
        this._keepStep();
        const [k, val] = v.split('|');
        this._w.v[k] = val;
        if (k === 'tipo') {
          const pct = this._pct(val);
          const cc = calcRimb(this._w.v.prezzo, this._w.v.costo, pct); if (cc != null) this._w.v.rimborso = cc;
        }
        this._render();
      }
      else if (a === 'fdd') { this._s.fddOpen = !this._s.fddOpen; this._render(); }
      else if (a === 'filter') {
        const f = this._s.filters;
        if (v === 'Tutti') this._s.filters = [];
        else { const i = f.indexOf(v); if (i >= 0) f.splice(i, 1); else f.push(v); }
        try { localStorage.setItem('ordini_amazon_filtri', JSON.stringify(this._s.filters)); } catch (e) {}
        this._s.limit = 15; this._render();
      }
      else if (a === 'sort') { const cur = this._s.sort; this._s.sort = cur && cur.k === v ? { k: v, d: -cur.d } : { k: v, d: 1 }; this._render(); }
      else if (a === 'riepilogo') { this._rec = Number(v); this._render(); }
      else if (a === 'rec-close') { this._rec = null; this._confirmDel = null; this._render(); }
      else if (a === 'advance') this._advance(Number(v));
      else if (a === 'edit') {
        const x = this._s.items.find(i => i.nr === Number(v));
        if (x) {
          const vv = {};
          Object.keys(x).forEach(k => { vv[k] = x[k] == null ? '' : String(x[k]); });
          vv.prezzo = x.prezzo == null ? '' : String(x.prezzo);
          vv.rimborso = x.rimborso == null ? '' : String(x.rimborso);
          vv.costo = x.costo == null ? '' : String(x.costo);
          vv.profilo = x.amazon || '';
          this._rec = null;
          this._w = { i: 0, v: vv, err: '', edit: x.nr, orig: { stato: x.stato, ultima: x.ultima || '' } };
          this._render();
        }
      }
      else if (a === 'delete') { this._confirmDel = Number(v); this._render(); }
      else if (a === 'del-no') { this._confirmDel = null; this._render(); }
      else if (a === 'del-yes') this._del(Number(v));
      else if (a === 'foto-close') { this._foto = null; this._render(); }
      else if (a === 'foto-save') this._saveFoto();
      else if (a === 'more') { this._s.limit += 15; this._render(); }
      else if (a === 'again') { this._ok = null; this._w = { i: 0, v: { stato: 'Spedito' }, err: '' }; this._render(); }
      else if (a === 'settings') { this._set = { v: Object.assign({}, this._s.cfg), err: '' }; this._render(); }
      else if (a === 'set-close') { this._set = null; this._render(); }
      else if (a === 'set-save') this._saveSettings();
    }

    async _del(nr) {
      if (this._busy) return;
      this._busy = true;
      try {
        await this._hass.callApi('POST', 'ordini_amazon/elimina', { nr });
        this._confirmDel = null; this._rec = null;
        await this._load();
      } catch (e) { this._s.err = 'Eliminazione non riuscita: ' + ((e && e.message) || e); this._render(); }
      this._busy = false;
    }

    async _saveFoto() {
      const x = this._s.items.find(i => i.nr === this._foto); if (!x) return;
      const link = (this._r.querySelector('#frec') || {}).value || '';
      const file = (this._r.querySelector('#ffile') || {}).files;
      let foto = null;
      if (file && file[0]) {
        foto = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(file[0]); });
      }
      const d = Object.assign({}, x, { ultima: oggiYmd(), stato: 'Attesa Rimborso', link_recensione: link.trim() || x.link_recensione || x.recensione || '', foto: foto || x.foto || '' });
      this._busy = true;
      try { await this._hass.callApi('POST', 'ordini_amazon/salva', d); this._foto = null; await this._load(); }
      catch (e) { this._s.err = 'Salvataggio non riuscito: ' + ((e && e.message) || e); this._render(); }
      this._busy = false;
    }

    async _saveSettings() {
      const s = this._set; if (!s) return;
      const out = {}; let err = '';
      this._r.querySelectorAll('.set-inp').forEach(i => {
        const n = parseInt(i.value, 10);
        if (isNaN(n) || n < 1 || n > 90) err = 'Usa numeri interi tra 1 e 90.';
        out[i.dataset.k] = n;
      });
      if (err) { s.err = err; this._render(); return; }
      try {
        const res = await this._hass.callApi('POST', 'ordini_amazon/impostazioni', out);
        this._s.cfg = Object.assign({}, DEFAULT_SET, res || out);
        this._set = null; this._render();
      } catch (e) { s.err = 'Salvataggio impostazioni non riuscito: ' + ((e && e.message) || e); this._render(); }
    }

    async _advance(nr) {
      const x = this._s.items.find(i => i.nr === nr);
      if (!x || this._busy) return;
      const idx = SEQ.indexOf(x.stato);
      if (idx < 0 || idx >= SEQ.length - 1) return;
      const next = SEQ[idx + 1];
      // Da recensire -> Attesa Rimborso: popup Carica foto (link recensione + foto facoltativa)
      if (x.stato === 'Da recensire' && next === 'Attesa Rimborso') { this._foto = nr; this._render(); return; }
      const d = Object.assign({}, x, { stato: next, ultima: oggiYmd() });
      this._busy = true;
      try { await this._hass.callApi('POST', 'ordini_amazon/salva', d); await this._load(); }
      catch (e) { this._s.err = 'Aggiornamento non riuscito: ' + ((e && e.message) || e); this._render(); }
      this._busy = false;
    }

    _closeAll() {
      this._w = null; this._ok = null; this._set = null; this._rec = null; this._foto = null; this._confirmDel = null;
      this._render();
    }

    // legge i valori del passo corrente dal DOM
    _keepStep() {
      if (!this._w) return;
      const st = STEPS[this._w.i]; if (!st) return;
      const el = this._r.querySelector('[data-k]');
      if (!el) return;
      if (st.k === 'prezzo') {
        this._w.v.prezzo = (this._r.querySelector('[data-k="prezzo"]') || {}).value || '';
        this._w.v.costo = (this._r.querySelector('[data-k="costo"]') || {}).value || '';
        const rimbDom = (this._r.querySelector('[data-k="rimborso"]') || {}).value || '';
        const pct = this._pct(this._w.v.tipo);
        const p = toNum((this._r.querySelector('[data-k="prezzo"]') || {}).value);
        const cc = calcRimb((this._r.querySelector('[data-k="prezzo"]') || {}).value, this._w.v.costo, pct);
        if (cc != null) this._w.v.rimborso = cc; else this._w.v.rimborso = rimbDom;
      } else if (st.k === 'note') {
        this._w.v.note = el.value || '';
      } else {
        this._w.v[st.k] = (el.value || '').trim();
      }
    }

    _next() {
      const w = this._w; if (!w || w.i >= STEPS.length) return;
      this._keepStep();
      const st = STEPS[w.i], v = w.v;
      let err = '';
      if (st.k === 'ordine') {
        if (!ORD_RE.test(v.ordine || '')) err = 'Numero ordine non valido: servono 3-7-7 cifre separate da trattini.';
        else if (this._s.items.some(x => x.ordine === v.ordine && x.nr !== w.edit)) err = 'Questo ordine è già registrato.';
      } else if (st.k === 'asin') {
        const a = asinDaInput(v.asin || '');
        if (!ASIN_RE.test(a)) err = 'Il codice ASIN deve avere 10 caratteri (oppure incolla il link Amazon).';
        else v.asin = a;
      } else if (st.k === 'prezzo') {
        const p = toNum(v.prezzo), r = toNum(v.rimborso);
        if (p == null || p < 0) err = 'Inserisci il prezzo intero.';
        else if (r == null || r < 0) err = 'Inserisci il rimborso.';
      } else if (st.k === 'avvisoGg') {
        const n = parseInt(v.avvisoGg, 10);
        if (isNaN(n) || n < 1 || n > 90) err = 'Usa un numero intero tra 1 e 90.';
        else v.avvisoGg = String(n);
      } else if (st.k === 'tipo') {
        if (!v.tipo) err = 'Scegli una tipologia.';
      } else if (st.k === 'profilo') {
        if (!v.profilo) err = 'Scegli un profilo.';
        else { v.amazon = v.profilo; v.telegram = v.profilo; v.paypal = v.profilo; }
      } else if (st.k === 'stato') {
        if (!v.stato) err = 'Scegli uno stato.';
      } else if (st.t === 'date') {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v[st.k] || '')) err = 'Scegli una data.';
      } else if (st.k === 'venditore' || st.k === 'articolo') {
        if (!v[st.k]) err = 'Questo campo è obbligatorio.';
      }
      if (err) { w.err = err; this._render(); return; }
      w.err = ''; w.i++;
      this._render();
    }

    _build() {
      const v = this._w.v;
      const prezzo = toNum(v.prezzo), rimb = toNum(v.rimborso), costo = toNum(v.costo);
      const pagato = costo != null ? r2(costo) : null;
      const nr = (this._w && this._w.edit) || (this._s.items.reduce((m, x) => Math.max(m, x.nr || 0), 0) + 1);
      const ag = toNum(v.avvisoGg);
      return {
        t: 'ord', nr, data: v.data, venditore: v.venditore, ordine: v.ordine, articolo: v.articolo, asin: v.asin,
        tipo: v.tipo, prezzo, rimborso: rimb, costo, tasse: v.tasse || 'No', pagato,
        amazon: v.amazon || '', telegram: v.telegram || '', paypal: v.paypal || '',
        stato: v.stato, ultima: (this._w.orig && this._w.orig.stato === v.stato && this._w.orig.ultima) ? this._w.orig.ultima : oggiYmd(), avviso: v.avviso || '', canale: v.canale || '', note: v.note || '',
        avvisoGg: ag != null && ag >= 1 ? Math.round(ag) : null,
      };
    }

    async _save() {
      const w = this._w; if (!w || this._busy) return;
      const d = this._build();
      this._busy = true; w.err = ''; this._render();
      try {
        await this._hass.callApi('POST', 'ordini_amazon/salva', d);
        this._w = null; this._ok = d; await this._load();
        clearTimeout(this._okT);
        this._okT = setTimeout(() => { this._ok = null; this._render(); }, 4000);
      } catch (e) { w.err = 'Salvataggio non riuscito: ' + ((e && e.message) || e); this._busy = false; this._render(); return; }
      this._busy = false;
    }

    _cd(x) {
      const sc = scadenza(x, this._s.cfg); if (!sc) return '';
      const today = oggiYmd();
      let t, c, late = false;
      if (sc.tipo === 'cal') {
        const d = diffDays(today, sc.data);
        if (d > 0) { t = 'Da recensire tra ' + d + (d === 1 ? ' giorno' : ' giorni'); c = '#fb923c'; }
        else { t = 'Scrivi la recensione: scaduto'; c = '#f87171'; late = true; }
      } else {
        if (sc.data > today) { const d = bizBetween(today, sc.data); t = 'Sollecito tra ' + d + (d === 1 ? ' giorno lavorativo' : ' giorni lavorativi'); c = '#facc15'; }
        else { t = 'Sollecita ora'; c = '#f87171'; late = true; }
      }
      return '<span class="cd' + (late ? ' blink' : '') + '" style="--c:' + c + '">' + esc(t) + '</span>';
    }

    _riepilogoDialog() {
      const x = this._s.items.find(i => i.nr === this._rec); if (!x) return '';
      const col = STC[x.stato] || '#a78bfa';
      const link = x.asin ? 'https://www.amazon.it/dp/' + encodeURIComponent(x.asin) : '';
      const plat = (k, lab, ico) => '<div class="rplat">' + ico + '<span>' + lab + '</span><b class="rpb" style="background:' + (PROF_COL[x[k]] || '#93a9c4') + '">' + esc(x[k] || '–') + '</b></div>';
      const icoA = ICO_A, icoT = ICO_T, icoP = ICO_P;
      const rows = [
        ['Data', x.data ? fDate(x.data) : '–'], ['Venditore', x.venditore], ['N. ordine', x.ordine], ['Articolo', x.articolo],
        ['ASIN', x.asin], ['Tipologia', x.tipo], ['Prezzo intero', fEur(toNum(x.prezzo))], ['Costo a carico mio', x.costo ? fEur(toNum(x.costo)) : '–'],
        ['Rimborso', fEur(toNum(x.rimborso))], ['Tasse PayPal coperte', x.tasse], ['Stato', x.stato], ['Ultima data', x.ultima ? fDate(x.ultima) : '–'],
        ['Note', x.note], ['Canale', x.canale], ['Pagato', fEur(toNum(x.pagato))],
      ].map(([k, v]) => '<div><span>' + esc(k) + '</span><b>' + esc(v == null || v === '' ? '–' : v) + '</b></div>').join('');
      const asinHtml = x.asin ? '<a class="link" href="' + esc(link) + '" target="_blank" rel="noopener">' + esc(x.asin) + ' ↗</a>' : '–';
      const sc = scadenza(x, this._s.cfg);
      const warn = sc && scaduto(x, this._s.cfg) ? '<div class="alert' + (sc.tipo === 'lav' ? ' rimb' : '') + '">' + (sc.tipo === 'lav' ? 'Attesa rimborso scaduta: sollecita.' : 'Da recensire: scrivi la recensione, sono passati ' + sc.giorni + ' giorni.') + '</div>' : '';
      const idx = SEQ.indexOf(x.stato);
      const next = idx >= 0 && idx < SEQ.length - 1 ? SEQ[idx + 1] : null;
      const del = this._confirmDel === x.nr
        ? '<div class="alert">Eliminare l\'ordine #' + esc(x.nr) + '? L\'operazione non si annulla.</div><div class="dbtn"><button class="g" data-a="del-no">Annulla</button><button class="d" data-a="del-yes" data-v="' + esc(x.nr) + '">Conferma elimina</button></div>'
        : '<div class="dbtn"><button class="d" data-a="delete" data-v="' + esc(x.nr) + '">Elimina ordine</button></div>';
      return '<div class="ov full"><div class="dlg full-dlg">' +
        '<div class="top"><span>Riepilogo #' + esc(x.nr) + '</span><button class="x" data-a="rec-close">✕</button></div>' +
        '<div class="dcard" style="--c:' + col + '"><div class="prog"><span class="progn">#' + esc(x.nr) + '</span></div><div class="q" style="font-size:18px;margin:6px 0">' + esc(x.articolo || '') + '</div>' +
          '<div style="font-size:13px;color:#93a9c4">' + esc(x.venditore || '') + ' · <span class="st" style="--c:' + col + '">' + esc(x.stato || '–') + '</span></div></div>' +
        warn + this._cd(x) +
        '<div class="dtile"><div><small>PREZZO</small><b style="color:#f87171">' + fEur(toNum(x.prezzo)) + '</b></div><div><small>DA RIMBORSARE</small><b style="color:#fb923c">' + fEur(x.stato === 'Rimborsato' ? 0 : toNum(x.rimborso)) + '</b></div><div><small>RIMBORSATO</small><b style="color:#34d399">' + fEur(x.stato === 'Rimborsato' ? toNum(x.rimborso) : 0) + '</b></div></div>' +
        '<div class="rplats">' + plat('amazon', 'Amazon', icoA) + plat('telegram', 'Telegram', icoT) + plat('paypal', 'PayPal', icoP) + '</div>' +
        '<div class="sum">' + rows + '</div>' +
        '<div style="margin:10px 0;font-size:13px;color:#93a9c4">Articolo su Amazon: ' + asinHtml + '</div>' +
        ((x.link_recensione || x.recensione) ? '<a class="recbtn" href="' + esc((x.link_recensione || x.recensione)) + '" target="_blank" rel="noopener">Apri recensione ↗</a>' : (x.stato === 'Attesa Rimborso' ? '<div class="hint" style="margin:6px 0">Nessun link recensione salvato.</div>' : '')) +
        (next ? '<button class="dnext" data-a="advance" data-v="' + esc(x.nr) + '">Passa a ' + esc(next) + ' →</button>' : '') +
        '<div class="dbtn"><button class="g" data-a="rec-close">Chiudi</button><button class="p" data-a="edit" data-v="' + esc(x.nr) + '">Modifica ordine</button></div>' +
        del +
      '</div></div>';
    }

    _fotoDialog() {
      const x = this._s.items.find(i => i.nr === this._foto); if (!x) return '';
      return '<div class="ov"><div class="dlg">' +
        '<div class="top"><span>Recensione · #' + esc(x.nr) + '</span><button class="x" data-a="foto-close">✕</button></div>' +
        '<div class="q" style="margin-top:8px">Recensione pubblicata</div>' +
        '<div class="lbl">Link recensione</div><input id="frec" class="inp" type="text" placeholder="https://www.amazon.it/review/..." value="' + esc((x.link_recensione || x.recensione) || '') + '">' +
        '<div class="lbl">Carica foto (facoltativa)</div><input id="ffile" class="inp" type="file" accept="image/*" style="font-size:13px;padding:10px">' +
        '<div class="btns"><button class="btn g" data-a="foto-close">Annulla</button><button class="btn p" data-a="foto-save">Conferma</button></div>' +
      '</div></div>';
    }

    _settingsDialog() {
      const s = this._set; if (!s) return '';
      const v = s.v;
      return '<div class="ov"><div class="dlg">' +
        '<div class="top"><span>Impostazioni avvisi</span><button class="x" data-a="set-close">✕</button></div>' +
        '<div class="q" style="margin-top:8px">Giorni di avviso</div>' +
        '<div class="sett">' +
          '<div><label>Da recensire (giorni di calendario)</label><input class="inp set-inp" type="number" inputmode="numeric" min="1" max="90" data-k="giorni_recensione" value="' + esc(v.giorni_recensione) + '"><small>Dopo questi giorni dallo stato, il pulsante lampeggia.</small></div>' +
          '<div><label>Attesa Rimborso (giorni lavorativi)</label><input class="inp set-inp" type="number" inputmode="numeric" min="1" max="90" data-k="giorni_rimborso_lavorativi" value="' + esc(v.giorni_rimborso_lavorativi) + '"><small>Lunedì-venerdì, senza festività.</small></div>' +
        '</div>' +
        (s.err ? '<div class="err">' + esc(s.err) + '</div>' : '') +
        '<div class="btns"><button class="btn g" data-a="set-close">Annulla</button><button class="btn p" data-a="set-save">Salva</button></div>' +
      '</div></div>';
    }

    _platIco(k) { return k === 'amazon' ? ICO_A : k === 'telegram' ? ICO_T : ICO_P; }

    _wizardStep(st, w) {
      const v = w.v;
      if (st.k === 'data') return '<input class="inp" data-k="data" type="date" value="' + esc(v.data || oggiYmd()) + '">';
      if (st.k === 'venditore') {
        const chips = this._sugsVenditori().map(s => '<button class="chip' + (s === v.venditore ? ' on' : '') + '" data-a="pick" data-v="venditore|' + esc(s) + '">' + esc(s) + '</button>').join('');
        return '<input class="inp" data-k="venditore" type="text" placeholder="es. Amazon" value="' + esc(v.venditore || '') + '">' + (chips ? '<div class="chips" style="margin-top:10px">' + chips + '</div>' : '');
      }
      if (st.k === 'ordine') return '<input class="inp" data-k="ordine" type="text" inputmode="numeric" placeholder="405-0843882-1712347" value="' + esc(v.ordine || '') + '">';
      if (st.k === 'articolo') return '<input class="inp" data-k="articolo" type="text" placeholder="es. Aspirapolvere p18" value="' + esc(v.articolo || '') + '">';
      if (st.k === 'asin') return '<input class="inp" data-k="asin" type="text" placeholder="B0HMVNRHKT oppure https://www.amazon.it/dp/..." value="' + esc(v.asin || '') + '">';
      if (st.k === 'tipo') {
        const pc = TIPI_PCT.map(t => '<button class="pill' + (v.tipo === t ? ' on' : '') + '" style="background:' + TIPO_COL[t] + '" data-a="pick" data-v="tipo|' + esc(t) + '">' + esc(t) + '</button>').join('');
        const al = TIPI_ALTRI.map(t => '<button class="pill' + (v.tipo === t ? ' on' : '') + '" style="background:' + TIPO_COL[t] + '" data-a="pick" data-v="tipo|' + esc(t) + '">' + esc(t) + '</button>').join('');
        return '<div class="pills">' + pc + '</div><div class="lbl">Altre</div><div class="pills">' + al + '</div>';
      }
      if (st.k === 'prezzo') {
        const costo = tipoSenzaPct(v.tipo)
          ? '<div><label>Costo a carico mio (€)</label><input class="inp" data-k="costo" inputmode="decimal" type="text" value="' + esc(v.costo || '') + '"></div>'
          : '';
        return '<div class="pair"><div><label>Prezzo intero (€)</label><input class="inp" data-k="prezzo" inputmode="decimal" type="text" value="' + esc(v.prezzo || '') + '"></div>' + costo + '</div>' +
               '<div class="lbl">Rimborso (€' + (tipoSenzaPct(v.tipo) ? '' : ', calcolato dalla %') + ')</div><input class="inp" data-k="rimborso" inputmode="decimal" type="text" value="' + esc(v.rimborso || '') + '">' +
               '<div class="lbl">Tasse PayPal coperte</div><div class="tog">' +
                 ['Sì', 'No'].map(o => '<button class="' + ((v.tasse || 'No') === o ? 'on' : '') + '" data-a="tog" data-v="tasse|' + o + '">' + o + '</button>').join('') +
               '</div>';
      }
      if (st.k === 'avvisoGg') return '<div class="lbl">Giorni (precompilato, modificabile)</div><input class="inp" data-k="avvisoGg" inputmode="numeric" type="text" value="' + esc(v.avvisoGg || String(this._s.cfg.giorni_recensione)) + '">';
      if (st.k === 'profilo') {
        const plat = '<div class="plat">' + ['amazon', 'telegram', 'paypal'].map(p => '<div>' + this._platIco(p) + '<span>' + (p === 'amazon' ? 'Amazon' : p === 'telegram' ? 'Telegram' : 'PayPal') + '</span></div>').join('') + '</div>';
        const pills = PROFILI.map(p => '<button class="pill' + (v.profilo === p ? ' on' : '') + '" style="background:' + PROF_COL[p] + '" data-a="pick" data-v="profilo|' + esc(p) + '">' + esc(p) + '</button>').join('');
        return plat + '<div class="wrapsel">Scegli il profilo: vale per tutti e tre</div><div class="grid2">' + pills + '</div>';
      }
      if (st.k === 'stato') {
        const ord = STATI_ORD.map(s => '<button class="pill' + (v.stato === s ? ' on' : '') + '" style="background:' + STC[s] + '" data-a="pick" data-v="stato|' + esc(s) + '">' + esc(s) + '</button>').join('');
        const ext = STATI_EXTRA.map(s => '<button class="pill' + (v.stato === s ? ' on' : '') + '" style="background:' + STC[s] + '" data-a="pick" data-v="stato|' + esc(s) + '">' + esc(s) + '</button>').join('');
        return '<div class="pills">' + ord + '</div><div class="pills" style="margin-top:8px">' + ext + '</div>';
      }
      if (st.k === 'note') return '<textarea class="inp" data-k="note" placeholder="Scrivi una nota…">' + esc(v.note || '') + '</textarea>';
      return '';
    }

    _dialog() {
      if (this._set) return this._settingsDialog();
      if (this._foto != null) return this._fotoDialog();
      if (this._rec != null && !this._w && !this._ok) return this._riepilogoDialog();
      if (this._ok) {
        const d = this._ok;
        return '<div class="ov"><div class="dlg"><div class="okw"><div class="ck"><ha-icon icon="mdi:check-bold"></ha-icon></div>' +
          '<h2>Ordine registrato!</h2><p>N. <b>' + d.nr + '</b> · ' + esc(d.articolo) + '<br><span style="color:#93a9c4">' + esc(d.ordine) + '</span></p></div>' +
          '<div class="btns"><button class="btn g" data-a="close">Chiudi</button><button class="btn p" data-a="again">Nuovo ordine</button></div></div></div>';
      }
      const w = this._w; if (!w) return '';
      const n = STEPS.length, i = w.i;
      let inner;
      if (i >= n) {
        const d = this._build();
        const rows = [
          ['Data', fDate(d.data)], ['Venditore', d.venditore], ['N. ordine', d.ordine], ['Articolo', d.articolo], ['ASIN', d.asin],
          ['Tipologia', d.tipo], ['Prezzo', fEur(d.prezzo)], ['Rimborso', fEur(d.rimborso)], ['Costo a carico mio', fEur(d.costo)],
          ['Tasse PayPal coperte', d.tasse], ['Profilo', w.v.profilo || '–'], ['Stato', d.stato], ['Note', d.note || '–'],
          ['Pagato', fEur(d.pagato)],
        ].map(([k, v]) => '<div><span>' + esc(k) + '</span><b>' + esc(v == null || v === '' ? '–' : v) + '</b></div>').join('');
        inner = '<div class="top"><span>Riepilogo</span><button class="x" data-a="close">✕</button></div><div class="bar"><i style="width:100%"></i></div>' +
          '<div class="q">Controlla e salva</div><div class="sum">' + rows + '</div>' +
          (w.err ? '<div class="err">' + esc(w.err) + '</div>' : '') +
          '<div class="btns"><button class="btn g" data-a="back">Indietro</button><button class="btn p" data-a="save">' + (this._busy ? 'Salvo…' : (w.edit ? 'Salva modifiche' : 'Salva ordine')) + '</button></div>';
      } else {
        const st = STEPS[i];
        inner = '<div class="top"><span>Passo ' + (i + 1) + ' di ' + n + '</span><button class="x" data-a="close">✕</button></div>' +
          '<div class="bar"><i style="width:' + Math.round(i / n * 100) + '%"></i></div><div class="q">' + esc(st.l) + (st.o ? ' <small style="font-weight:600;color:#93a9c4">(facoltativo)</small>' : '') + '</div>' +
          this._wizardStep(st, w) +
          (st.hint ? '<div class="hint">' + esc(st.hint) + '</div>' : '') +
          (w.err ? '<div class="err">' + esc(w.err) + '</div>' : '') +
          '<div class="btns">' + (i > 0 ? '<button class="btn g" data-a="back">Indietro</button>' : '') + '<button class="btn p" data-a="next">' + (i === n - 1 ? 'Riepilogo' : 'Avanti') + '</button></div>';
      }
      return '<div class="ov"><div class="dlg">' + inner + '</div></div>';
    }

    _renderList() {
      const root = this._r.querySelector('.list'); if (!root) return;
      root.innerHTML = this._listHtml();
    }
    _listHtml() {
      const s = this._s; if (!s.ready) return '';
      const q = (s.q || '').trim().toLowerCase();
      const byQ = x => !q || [x.articolo, x.venditore, x.ordine, x.asin, x.amazon, x.nr].some(v => String(v == null ? '' : v).toLowerCase().includes(q));
      const list = s.items.filter(x => (s.filters.length === 0 || s.filters.includes(x.stato)) && byQ(x));
      const SF = { nr: 'nr', data: 'data', profilo: 'amazon', articolo: 'articolo', venditore: 'venditore', ordine: 'ordine', asin: 'asin', tipo: 'tipo', prezzo: 'prezzo', rimborso: 'rimborso', stato: 'stato', agg: 'ultima' };
      const NUM = { nr: 1, prezzo: 1, rimborso: 1 };
      if (s.sort && SF[s.sort.k]) {
        const f = SF[s.sort.k], nm = !!NUM[s.sort.k];
        const val = x => nm ? (toNum(x[f]) ?? -Infinity) : String(x[f] == null ? '' : x[f]).toLowerCase();
        list.sort((a, b) => { const x = val(a), y = val(b); const r = x < y ? -1 : x > y ? 1 : 0; return (r * s.sort.d) || ((a.nr || 0) - (b.nr || 0)); });
      }
      let out = '';
      if (!list.length) out += '<div class="empty">Nessun ordine. Tocca “Nuovo ordine” per iniziare.</div>';
      const dS = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(2, 4) : '–';
      if (list.length) {
        const HD = [['nr', 'NR'], ['data', 'Data'], ['profilo', 'Profilo'], ['articolo', 'Articolo'], ['venditore', 'Venditore'], ['ordine', 'N. ordine'], ['asin', 'ASIN'], ['tipo', 'Tipo'], ['prezzo', 'Prezzo', 'r'], ['rimborso', 'Rimborso', 'r'], ['stato', 'Stato'], ['agg', 'Agg.'], ['', 'Avviso'], ['', '']];
        out += '<div class="thead">' + HD.map(([k, l, c]) => {
          if (!l) return '<span></span>';
          if (!k) return '<span class="' + (c || '') + '">' + l + '</span>';
          const ar = s.sort && s.sort.k === k ? (s.sort.d > 0 ? ' ▲' : ' ▼') : '';
          return '<span class="' + (c || '') + ' sort" data-a="sort" data-v="' + k + '">' + l + ar + '</span>';
        }).join('') + '</div>';
      }
      out += list.slice(0, s.limit).map((x, i) => {
        const col = STC[x.stato] || '#a78bfa';
        const blink = x.stato === 'Da recensire' && scaduto(x, s.cfg) ? ' blink' : '';
        const pc = PROF_COL[x.amazon] || '#93a9c4';
        const tipo = x.tipo ? '<span class="tpill" style="background:' + (TIPO_COL[x.tipo] || '#22d3ee') + '">' + esc(x.tipo) + '</span>' : '';
        return '<div class="trow' + (i % 2 ? ' alt' : '') + '" data-a="riepilogo" data-v="' + esc(x.nr) + '" style="--c:' + col + '">' +
          '<span class="c nr">#' + esc(x.nr) + '</span>' +
          '<span class="c">' + esc(dS(x.data)) + '</span>' +
          '<span class="c">' + (x.amazon ? '<span class="pbadge" style="background:' + pc + '">' + esc(x.amazon) + '</span>' : '') + '</span>' +
          '<span class="c art">' + esc(x.articolo || '') + '</span>' +
          '<span class="c ven">' + esc(x.venditore || '') + '</span>' +
          '<span class="c ord">' + esc(x.ordine || '') + '</span>' +
          '<span class="c asin">' + (x.asin ? '<a class="asinl" href="https://www.amazon.it/dp/' + esc(x.asin) + '" target="_blank" rel="noopener" onclick="event.stopPropagation()">' + esc(x.asin) + ' ↗</a>' : '') + '</span>' +
          '<span class="c">' + tipo + '</span>' +
          '<span class="c r pz">' + fEur(toNum(x.prezzo)) + '</span>' +
          '<span class="c r rb">' + fEur(toNum(x.rimborso)) + '</span>' +
          '<span class="c"><span class="st' + blink + '" style="--c:' + col + '">' + esc(x.stato || '–') + '</span></span>' +
          '<span class="c agg">' + esc(dS(x.ultima)) + '</span>' +
          '<span class="c avv">' + this._cd(x) + '</span>' +
          '<span class="c"><span class="rbtn">Riepilogo ⤢</span></span>' +
          '</div>';
      }).join('');
      if (list.length > s.limit) out += '<button class="more" data-a="more">Mostra altri (' + (list.length - s.limit) + ')</button>';
      return '<div class="tbl">' + out + '</div>';
    }

    _render() {
      const c = this._c; if (!c) return;
      const s = this._s;
      let body = '';
      if (s.err && !s.ready) body = '<div class="msg">' + esc(s.err) + '</div>';
      else if (!s.ready) body = '<div class="empty">Carico gli ordini…</div>';
      else {
        const stati = ['Tutti', ...STATI_ORD, ...STATI_EXTRA];
        const cnt = st => st === 'Tutti' ? s.items.length : s.items.filter(x => x.stato === st).length;
        const avvisi = s.items.filter(x => scaduto(x, s.cfg));
        const alertHtml = avvisi.length ? '<div class="alerts">' + avvisi.map(x => {
          const sc = scadenza(x, s.cfg);
          return sc.tipo === 'lav'
            ? '<div class="alert rimb">#' + esc(x.nr) + ' · ' + esc(x.articolo) + ': attesa rimborso scaduta (' + sc.giorni + ' giorni lavorativi). Sollecita.</div>'
            : '<div class="alert">#' + esc(x.nr) + ' · ' + esc(x.articolo) + ': da recensire, sono passati ' + sc.giorni + ' giorni.</div>';
        }).join('') + '</div>' : '';
        body = alertHtml +
          '<input class="search" type="search" placeholder="Cerca in tutti gli ordini…" value="' + esc(s.q || '') + '">' +
          '<div class="fdd"><button class="fbtn" data-a="fdd">' + (s.filters.length ? 'Stato: ' + s.filters.map(f => '<span style="color:' + STC[f] + '">' + esc(f) + '</span>').join(', ') : 'Tutti gli stati') + ' <span class="car">▾</span></button>' +
          (s.fddOpen ? '<div class="fmenu">' + stati.map(t => { const on = t === 'Tutti' ? s.filters.length === 0 : s.filters.includes(t); const c = t === 'Tutti' ? '#e8f1fb' : STC[t]; return '<button class="fopt' + (on ? ' on' : '') + '" style="--c:' + c + '" data-a="filter" data-v="' + esc(t) + '"><i></i>' + esc(t) + ' <small>' + cnt(t) + '</small></button>'; }).join('') + '</div>' : '') + '</div>' +
          '<div class="list"></div>';
        const list = s.items.filter(x => (s.filters.length === 0 || s.filters.includes(x.stato)));
        if (list.length) {
          const sum = k => list.reduce((a, x) => a + (toNum(x[k]) || 0), 0);
          const rimbOk = list.filter(x => x.stato === 'Rimborsato').reduce((a, x) => a + (toNum(x.rimborso) || 0), 0);
          const daRimb = list.filter(x => x.stato !== 'Rimborsato').reduce((a, x) => a + (toNum(x.rimborso) || 0), 0);
          body += '<div class="tot"><div><small>Prezzo</small><b>' + fEur(sum('prezzo')) + '</b></div><div><small>Da rimborsare</small><b>' + fEur(daRimb) + '</b></div><div><small>Rimborsato</small><b>' + fEur(rimbOk) + '</b></div></div>';
        }
      }
      const focus = this._r.activeElement && this._r.activeElement.classList && this._r.activeElement.classList.contains('search');
      this._r.innerHTML = '<style>' + CSS + '</style><ha-card><div class="w"><div class="head"><div class="logo"><ha-icon icon="mdi:package-variant-closed"></ha-icon></div><div class="title">' + esc(c.title) +
        '</div><div class="ver">v' + VERSIONE + '</div><button class="ico" data-a="settings" title="Impostazioni avvisi"><ha-icon icon="mdi:cog"></ha-icon></button><button class="add" data-a="new"><ha-icon icon="mdi:plus"></ha-icon><span>Nuovo ordine</span></button></div>' + body + '</div></ha-card>' + this._dialog();
      if (s.ready) this._renderList();
      if (focus) { const se = this._r.querySelector('.search'); if (se) { se.focus(); try { se.setSelectionRange(se.value.length, se.value.length); } catch (_) { /* ignore */ } } }
    }
  }

  if (!customElements.get('igor-ordini-card')) customElements.define('igor-ordini-card', IgorOrdiniCard);
  window.customCards = window.customCards || [];
  window.customCards.push({ type: 'igor-ordini-card', name: 'Ordini Amazon', description: 'Registro ordini Amazon con inserimento guidato a passi' });
})();
