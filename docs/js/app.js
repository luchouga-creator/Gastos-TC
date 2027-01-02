/* Gastos TC — app para el celular. Datos en una Hoja de Google a través de Apps Script. */
(() => {
'use strict';

/* ---------- utilidades ---------- */
const MES = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
const MESL = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const DIA = ['dom','lun','mar','mié','jue','vie','sáb'];
const COLORS = ['#2457d6','#15aabf','#9c36b5','#f08c00','#5f3dc4','#e0b000','#20c997','#66a80f','#a61e4d','#e64980','#fd7e14','#495057','#7c5e3c','#adb5bd','#0b7285','#c92a2a'];
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => (n < 0 ? '-$' : '$') + Math.round(Math.abs(n)).toLocaleString('es-CL');
const fmtU = n => (n < 0 ? '-US$ ' : 'US$ ') + Math.abs(n).toLocaleString('es-CL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtK =n => Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toLocaleString('es-CL', {maximumFractionDigits: 1}) + 'M' : Math.abs(n) >= 1e3 ? '$' + Math.round(n / 1e3) + 'k' : fmt(n);
const pad = n => String(n).padStart(2, '0');
const ds = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d || 1); };
const today = () => ds(new Date());
const dim = (y, m) => new Date(y, m, 0).getDate();
const DAY = 864e5;
const dd = (a, b) => Math.round((b - a) / DAY);
const mi = s => { const p = String(s).split('-').map(Number); return p[0] * 12 + p[1] - 1; };
const mk = i => Math.floor(i / 12) + '-' + pad(i % 12 + 1);
const fd = d => d.getDate() + ' ' + MES[d.getMonth()];
const fds = s => s ? fd(pd(s)) + ' ' + s.slice(0, 4) : '—';
function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
const LS = {
  get(k, d) { try { const v = localStorage.getItem('gtc.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('gtc.' + k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem('gtc.' + k); } catch (e) {} }
};
function toast(t) { const e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.h); toast.h = setTimeout(() => e.style.display = 'none', 4200); }

/* ---------- estado ---------- */
const S = { all: new Map(), cats: new Map(), fixed: new Map(), rules: new Map(), estados: new Map(), boletas: new Map(), cfg: {},
  tried: new Set(), cyc: null, view: 'resumen', q: '', fcat: '', loaded: false, editTx: null, editCat: null, editFix: null, catColor: COLORS[0], busy: false, reading: '' };
let API = LS.get('api', null);
let OUT = LS.get('outbox', []);
/* Solo lectura: el servidor rechaza cualquier cambio de esta clave; aquí además se esconden los botones de edición. */
let RO = false;
function setRO(v) { RO = !!v; LS.set('ro', RO); document.body.classList.toggle('ro', RO); if (RO && OUT.length) { OUT = []; LS.del('outbox'); } }
setRO(LS.get('ro', false));
const TBL = () => ({ Movimientos: S.all, Categorias: S.cats, Fijos: S.fixed, Reglas: S.rules, Estados: S.estados, Boletas: S.boletas });

function applyData(d) {
  const m = arr => new Map((arr || []).map(r => [r.id, r]));
  S.all = m(d.Movimientos); S.cats = m(d.Categorias); S.fixed = m(d.Fijos); S.rules = m(d.Reglas); S.estados = m(d.Estados); S.boletas = m(d.Boletas);
  S.cfg = Object.fromEntries((d.Config || []).map(r => [r.id, r.value]));
  OUT.forEach(localApply);
  S.loaded = true;
  buildCycles();
}
function snapshot() {
  const v = m => [...m.values()];
  return { Movimientos: v(S.all), Categorias: v(S.cats), Fijos: v(S.fixed), Reglas: v(S.rules), Estados: v(S.estados), Boletas: v(S.boletas), Config: Object.entries(S.cfg).map(([id, value]) => ({ id, value })) };
}
const cacheNow = () => LS.set('cache', snapshot());

/* ---------- servidor ---------- */
async function call(action, extra) {
  if (!API) throw Object.assign(new Error('Falta conectar la app'), { code: 'setup' });
  let r;
  try { r = await fetch(API.u, { method: 'POST', body: JSON.stringify(Object.assign({ key: API.k, action }, extra || {})) }); }
  catch (e) { throw Object.assign(new Error('Sin conexión'), { code: 'net' }); }
  if (!r.ok) throw Object.assign(new Error('El servidor respondió ' + r.status), { code: 'http' });
  let j; try { j = await r.json(); } catch (e) { throw Object.assign(new Error('Respuesta inesperada del servidor. Revisa la dirección.'), { code: 'http' }); }
  if (!j.ok) throw Object.assign(new Error(j.error || 'Error'), { code: j.code || 'server' });
  return j;
}
function localApply(op) {
  if (op.table === 'Config') { (op.rows || []).forEach(r => S.cfg[r.id] = r.value); return; }
  const M = TBL()[op.table]; if (!M) return;
  if (op.del) op.del.forEach(id => M.delete(id));
  else (op.rows || []).forEach(r => M.set(r.id, Object.assign({}, M.get(r.id) || {}, r)));
}
function save(ops) {
  ops = [].concat(ops).filter(o => o.del ? o.del.length : (o.rows || []).length);
  if (!ops.length) return;
  if (RO) { toast('Este teléfono es de solo lectura'); return; }
  ops.forEach(localApply); S.gen = (S.gen || 0) + 1;
  OUT.push(...ops); LS.set('outbox', OUT);
  cacheNow(); buildCycles(); render(); flush();
}
const put = (table, row) => save({ table, rows: [row] });
let flushing = false;
async function flush() {
  if (flushing || !OUT.length || !API) return;
  flushing = true;
  try {
    while (OUT.length) {
      let n = 0, size = 0;
      while (n < OUT.length && n < 30 && size < 400000) { size += JSON.stringify(OUT[n]).length; n++; }
      await call('batch', { ops: OUT.slice(0, n) });
      OUT.splice(0, n); LS.set('outbox', OUT);
    }
  } catch (e) { onErr(e, true); }
  finally { flushing = false; renderBanner(); }
}
async function load(quiet) {
  if (!API) return;
  try {
    await flush();
    let gen = S.gen, j = await call('load');
    // Si mientras tanto se guardó algo, lo recibido puede ser anterior a ese cambio: se pide de nuevo.
    if (S.gen !== gen) { await flush(); j = await call('load'); }
    setRO(j.solo);
    applyData(j.data); cacheNow();
    S.err = null;
    render();
    if (RO) return;
    dedupCuotas();
    mallFix();
    autoRead();
  } catch (e) { onErr(e, quiet); }
}
/** Si dos estados de cuenta se leyeron a la vez (por ejemplo en el PC y el celular), una compra en cuotas puede quedar
    dos veces. La copia que el último estado de cuenta ya no actualizó se oculta (se puede recuperar en la planilla). */
const RELEER = 'Se vuelve a leer su estado de cuenta';
function dedupCuotas() {
  if (S.reading) return;
  const hasta = id => { const e = S.estados.get(id); return e ? String(e.hasta || e.fecha || '') : ''; };
  const G = {};
  for (const t of live()) if (ncuo(t) > 1 && t.src == 'estado') (G[[t.card, t.date, t.amount, ncuo(t)].join('|')] ||= []).push(t);
  const hide = [];
  for (const L of Object.values(G)) {
    if (L.length < 2) continue;
    const top = L.map(t => hasta(t.stmt)).sort().pop();
    const keep = L.filter(t => hasta(t.stmt) == top), old = L.filter(t => hasta(t.stmt) != top);
    if (keep.length) old.forEach(t => hide.push({ id: t.id, hidden: true, ignore: true, note: 'Duplicado oculto' }));
  }
  // Dos compras de distinta fecha no comparten total, plazo y valor cuota si vinieron en estados distintos: una lectura antigua le pegó
  // a la más nueva los datos de la otra. Se vuelve a leer su estado de cuenta (una sola vez), que trae el monto correcto.
  const P = {}, mal = [];
  for (const t of visible()) if (ncuo(t) > 1 && t.src == 'estado' && hasta(t.stmt)) (P[[t.card, t.amount, ncuo(t), Math.round(+t.cuotaVal || 0)].join('|')] ||= []).push(t);
  for (const L of Object.values(P)) {
    if (L.length != 2) continue;
    const [a, b] = L.sort((x, y) => x.date.localeCompare(y.date)), e = S.estados.get(b.stmt);
    if (a.date != b.date && norm(a.merchant) != norm(b.merchant) && hasta(a.stmt) < hasta(b.stmt) && b.date < hasta(a.stmt) && b.note != RELEER && e && e.msgId && LS.get('pdfpass', '')) { mal.push(b); hide.push({ id: b.id, note: RELEER }); }
  }
  // Lo pegado antes del 21-12-2026 no reconocía los avisos de la tarjeta adicional y repitió algunas compras: se oculta la copia pegada.
  const pega = m => norm(m).replace(/ /g, ''), V = live().filter(t => t.date >= '2026-12-01' && t.date <= '2026-12-21' && ncuo(t) == 1);
  for (const p of V.filter(t => t.src == 'pegado' && !t.stmt && !t.time && +t.created < 1797822000000)) {
    const a = V.find(t => t.src == 'ifttt' && t.date == p.date && +t.amount === +p.amount && t.card != p.card && +t.created < +p.created && pega(t.merchant).startsWith(pega(p.merchant)));
    if (a) hide.push({ id: p.id, hidden: true, ignore: true, note: 'Duplicado oculto' });
  }
  // Filas dañadas por un error anterior: un cargo del estado de cuenta al que se le pegaron los datos de una compra en cuotas.
  // Se ocultan y su estado de cuenta se vuelve a leer, lo que las repara con el monto correcto.
  const bad = live().filter(t => t.src == 'estado' && ncuo(t) > 1 && t.note == 'Cargo o abono del estado de cuenta');
  bad.forEach(t => hide.push({ id: t.id, hidden: true, ignore: true }));
  const reread = [...new Set(bad.concat(mal).map(t => t.stmt))].map(id => S.estados.get(id)).filter(e => e && e.msgId).map(e => ({ id: e.id, estado: 'pendiente' }));
  if (hide.length) save([{ table: 'Movimientos', rows: hide }, { table: 'Estados', rows: reread }]);
}
/** Clasifica por monto las compras de comercios de mall (también las que trae el servidor desde IFTTT),
    salvo las que cambiaste a mano. */
function mallFix() {
  const rows = live().filter(t => t.tipo != 'ingreso' && t.src != 'cuenta' && !t.catManual && ncuo(t) == 1 && isMall(t.merchant) && mallCat(t.amount) && t.cat != mallCat(t.amount))
    .map(t => ({ id: t.id, cat: mallCat(t.amount) }));
  if (rows.length) save({ table: 'Movimientos', rows });
}
function onErr(e, quiet) {
  S.err = e;
  if (e.code === 'key') toast('La clave de la app no es correcta. Revísala en la configuración.');
  else if (!quiet) toast(e.code === 'net' ? 'Sin conexión: los cambios se enviarán cuando vuelva.' : e.message);
  renderBanner();
}

/* ---------- ciclos de facturación ---------- */
let CY = { known: new Map(), day: 24 };
function buildCycles() {
  const known = new Map();
  // Solo Santander en pesos fija el ciclo: las demás tarjetas se suman por fecha dentro de este ciclo.
  const ests = [...S.estados.values()].filter(e => (e.banco || 'santander') == 'santander' && e.moneda != 'USD' && e.tipo != 'cuenta').sort((a, b) => String(a.hasta || '').localeCompare(String(b.hasta || '')));
  for (const e of ests) for (const d of [e.desde, e.hasta, e.proxHasta]) if (d) known.set(mi(d), d);
  const last = [...known.values()].sort().pop();
  CY = { known, day: last ? +last.slice(8, 10) : (+S.cfg.closeDay || 24) };
}
const closing = i => CY.known.get(i) || `${Math.floor(i / 12)}-${pad(i % 12 + 1)}-${pad(Math.min(CY.day, dim(Math.floor(i / 12), i % 12 + 1)))}`;
function cycleOf(d) { let i = mi(d); if (d >= closing(i)) i++; else if (d < closing(i - 1)) i--; return i; }
function cycRange(i) { const start = pd(closing(i - 1)), close = pd(closing(i)); return { start, close, end: new Date(close.getTime() - DAY), days: dd(start, close) }; }
const cycName = i => MESL[i % 12][0].toUpperCase() + MESL[i % 12].slice(1) + ' ' + Math.floor(i / 12);
const cycShort = i => MES[i % 12] + ' ' + String(Math.floor(i / 12)).slice(2);

const ncuo = t => Math.max(1, +t.cuotas || 1);
const base = t => t.cyc ? mi(t.cyc) : cycleOf(t.date);
const c0 = t => t.ini ? mi(t.ini) : base(t) + (+t.defer || 0);
const cval = t => ncuo(t) == 1 ? +t.amount : (+t.cuotaVal || +t.amount / ncuo(t));
function charge(t, i) {
  if (t.ignore || t.hidden || !t.date || t.tipo == 'ingreso') return 0;
  if (ncuo(t) == 1) return base(t) == i ? +t.amount || 0 : 0;
  const k = i - c0(t);
  return k >= 0 && k < ncuo(t) ? cval(t) : 0;
}
const visible = () => [...S.all.values()].filter(t => !t.hidden && t.date);
const live = () => visible().filter(t => !t.ignore);
const cat = id => S.cats.get(id) || S.cats.get('otros') || { name: 'Otros', color: '#adb5bd', limit: 0 };
const catsSorted = () => [...S.cats.values()].sort((a, b) => (+a.order || 0) - (+b.order || 0) || String(a.name).localeCompare(b.name));
const cards = () => { try { return JSON.parse(S.cfg.cards || '{}'); } catch (e) { return {}; } };
const usdRate = () => +S.cfg.usd || 950;
const BANCO = { santander: 'Santander', cencosud: 'Cencosud Scotiabank', scotiabank: 'Visa Scotiabank', cmr: 'CMR Falabella' };
const cardBank = c => { for (const e of S.estados.values()) if (e.tarjeta == c && e.banco) return BANCO[e.banco]; return ''; };
const isCta = c => /^cta/.test(c || '');
const ctaInfo = c => { try { return JSON.parse(S.cfg['saldo_' + c] || '{}'); } catch (e) { return {}; } };
const ctaBank = c => ctaInfo(c).banco || '';
const cardName = c => c ? (cards()[c] || (isCta(c) ? (ctaInfo(c).tipo || 'Cuenta corriente') + ' ' + (ctaBank(c) ? ctaBank(c) + ' ' : '') + '••' + c.slice(3) : cardBank(c) ? cardBank(c) + ' ••' + c : 'Tarjeta ••' + c)) : '';

function norm(m) {
  return String(m || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/^(MERPAGO|MERCADOPAGO|MP|PAYU|DLO|SUMUP|TUU|PAYPAL|DP|HAULMER|TOKU|PAYSCAN)\s*\*\s*/, '')
    .replace(/[^A-Z0-9]+/g, ' ').trim();
}
const ruleKey = m => norm(m).replace(/ /g, '_').slice(0, 80) || 'x';
/* Comercios de mall: el banco muestra el nombre del mall para locales distintos (estacionamiento, patio de comidas,
   kioscos). Hasta $3.000 suele ser el estacionamiento; sobre eso, una compra en el mall. */
const MALL_PARK = 3000;
const isMall = m => / MALL /.test(' ' + norm(m) + ' ');
const mallCat = a => { const id = +a > 0 && +a <= MALL_PARK ? 'bencina' : 'compras'; return S.cats.has(id) ? id : ''; };
function guessCat(m, amount) {
  if (amount != null && isMall(m) && mallCat(amount)) return mallCat(amount);
  const r = S.rules.get(ruleKey(m)); if (r && S.cats.has(r.cat)) return r.cat;
  const N = ' ' + norm(m) + ' ';
  for (const c of catsSorted()) for (const k of String(c.kw || '').split(',')) { const w = norm(k); if (w && N.includes(' ' + w + ' ')) return c.id; }
  return S.cats.has('otros') ? 'otros' : (catsSorted()[0] || {}).id || 'otros';
}
function matchFixed(m) { const N = ' ' + norm(m) + ' '; for (const f of S.fixed.values()) { const w = norm(f.match); if (w && N.includes(' ' + w + ' ')) return f.id; } return ''; }

/* ---------- pagos compensados ----------
   Un gasto (por texto, en cualquier tarjeta o cuenta) que otra persona devuelve por transferencia. En cada ciclo
   se descuenta lo transferido del gasto y la misma cifra del ingreso: queda solo tu parte o, si sobra, ingreso. */
// Cada uno: n (nombre), g (texto del gasto) o c (categoría completa, p. ej. reembolsos del seguro contra Farmacia), i (quién transfiere).
const comps = () => { try { const L = JSON.parse(S.cfg.compensa || '[]'); return Array.isArray(L) ? L.filter(p => p && (p.g || p.c) && p.i) : []; } catch (e) { return []; } };
const hasWords = (m, k) => { const N = ' ' + norm(m) + ' ', W = norm(k).split(' ').filter(Boolean); return W.length > 0 && W.every(w => N.includes(' ' + w + ' ')); };
const COMP = new Map();
function compOf(ci) {
  if (COMP.has(ci)) return COMP.get(ci);
  // asCat: reembolsos que van dentro de una categoría como gasto negativo (p. ej. MetLife en Farmacia).
  const red = new Map(), asCat = new Map(), list = [], tx = live();
  for (const p of comps()) {
    const G = tx.filter(t => t.tipo != 'ingreso' && (p.c ? t.cat == p.c : hasWords(t.merchant, p.g))).map(t => [t, charge(t, ci)]).filter(x => x[1] > 0);
    const I = tx.filter(t => t.tipo == 'ingreso' && base(t) == ci && hasWords(t.merchant, p.i)).map(t => [t, +t.amount || 0]);
    const g = G.reduce((a, x) => a + x[1], 0), i = I.reduce((a, x) => a + x[1], 0);
    if (p.c) { I.forEach(([t]) => asCat.set(t.id, p.c)); list.push({ p, g, i, cut: i }); continue; }
    let cut = Math.min(g, i);
    list.push({ p, g, i, cut });
    for (const L of [G, I]) { let r = cut; for (const [t, v] of L) { const d = Math.min(v, r); if (d > 0) red.set(t.id, (red.get(t.id) || 0) + d); r -= d; } }
  }
  const o = { red, asCat, list }; COMP.set(ci, o); return o;
}
/** Lo que cuenta de un gasto en el ciclo, ya descontada la compensación. */
const chargeN = (t, ci) => { if (compOf(ci).asCat.has(t.id)) return t.ignore || base(t) != ci ? 0 : -(+t.amount || 0); const v = charge(t, ci); return v ? v - (compOf(ci).red.get(t.id) || 0) : 0; };
/** Lo que cuenta de un ingreso en el ciclo (la parte usada para compensar no es ingreso). */
const incomeN = (t, ci) => t.tipo == 'ingreso' && !t.ignore && !compOf(ci).asCat.has(t.id) ? (+t.amount || 0) - (compOf(ci).red.get(t.id) || 0) : 0;

/* ---------- tipos de ingreso ----------
   Se guardan en el campo cat del ingreso (ids con prefijo i_, para no chocar con las categorías de gasto). Si el ingreso
   no tiene tipo elegido, se deduce de la regla recordada para quien transfiere o de palabras del texto. */
const ITIPOS = [['i_sueldo', 'Sueldo', '#2f9e44'], ['i_honorarios', 'Honorarios y proyectos', '#1c7ed6'], ['i_arriendo', 'Arriendos', '#f08c00'], ['i_reembolso', 'Reembolsos y devoluciones', '#ae3ec9'], ['i_venta', 'Ventas', '#0c8599'], ['i_otros', 'Otros ingresos', '#868e96']];
const ITMAP = new Map(ITIPOS.map(([id, name, color]) => [id, { id, name, color }]));
const ITKW = [[/REMUNERACI|SUELDO|N[OÓ]MINA|LIQUIDACI[OÓ]N|AGUINALDO|BONO\b/i, 'i_sueldo'], [/HONORARIO|BOLETA/i, 'i_honorarios'], [/ARRIENDO|ARRENDAMIENTO/i, 'i_arriendo'], [/DEVOLUCI|REEMBOLSO|TESORER|REVERSO|\bSII\b|SEGURO/i, 'i_reembolso'], [/\bVENTA/i, 'i_venta']];
const incKey = m => 'i:' + ruleKey(m);
function guessInc(m) {
  const r = S.rules.get(incKey(m)); if (r && ITMAP.has(r.cat)) return r.cat;
  for (const [rx, id] of ITKW) if (rx.test(m || '')) return id;
  return 'i_otros';
}
const itype = t => ITMAP.has(t.cat) ? t.cat : guessInc(t.merchant);
/** Ingresos del ciclo (todas las cuentas y los anotados a mano), ya sin lo que compensa gastos. */
const incomeOf = ci => visible().filter(t => t.tipo == 'ingreso' && base(t) == ci).map(t => [t, incomeN(t, ci)]).filter(x => x[1] > 0);

/* ---------- mover disponible ----------
   Dentro de un ciclo se puede pasar parte del límite de una categoría a otra. El total no cambia y los límites de
   siempre tampoco: cada ciclo guarda sus propios movimientos en Config (mover_AAAA-MM), como { a: de, b: a, m: monto }. */
const movKey = ci => 'mover_' + mk(ci);
const conLim = id => +(S.cats.get(id) || {}).limit > 0;
const movidos = ci => { try { const L = JSON.parse(S.cfg[movKey(ci)] || '[]'); return Array.isArray(L) ? L.filter(x => x && conLim(x.a) && conLim(x.b) && +x.m > 0) : []; } catch (e) { return []; } };
/** Límite de una categoría en el ciclo, con lo que se movió. */
const limOf = (id, ci) => conLim(id) ? movidos(ci).reduce((s, x) => s + (x.b == id ? +x.m : 0) - (x.a == id ? +x.m : 0), +S.cats.get(id).limit) : 0;
/** Lo que se puede sacar de una categoría: lo que queda, menos sus gastos fijos que aún no se pagan. */
function paraMover(id, ci, C) {
  const pend = C.pending.filter(f => f.cat == id).reduce((a, f) => a + (+f.amount || 0), 0);
  return { pend, max: Math.max(0, Math.floor(limOf(id, ci) - (C.byCat[id] || 0) - pend)) };
}

/* ---------- cálculo de un ciclo ---------- */
function calc(ci) {
  const R = cycRange(ci), tx = live();
  const byCat = {}, byCard = {}, byM = {}, daily = new Array(R.days).fill(0), fixedPaid = new Set();
  let spent = 0, carry = 0;
  for (const t of tx) {
    const v = chargeN(t, ci); if (!v) continue;
    const tc = compOf(ci).asCat.get(t.id) || t.cat;
    spent += v; byCat[tc] = (byCat[tc] || 0) + v;
    const ck = t.card || 'manual'; byCard[ck] = (byCard[ck] || 0) + v;
    const k = norm(t.merchant) || '—'; byM[k] = byM[k] || { n: t.merchant, v: 0 }; byM[k].v += v;
    const inCycle = ncuo(t) == 1 || c0(t) == ci && base(t) == ci;
    const di = inCycle ? Math.min(R.days - 1, Math.max(0, dd(R.start, pd(t.date)))) : 0;
    if (!inCycle || t.fixedId || t.src == 'cuenta') carry += v;
    daily[di] += v;
  }
  // Pendiente de cada gasto fijo: lo que falta por ver en los movimientos. Lo que otra persona devuelve no se descuenta.
  const DC = delCiclo(ci), M = marcas(ci), pending = [];
  for (const f of S.fixed.values()) {
    const p = pagado(f, DC);
    if (p.ok || (p.sum && M[f.id])) { fixedPaid.add(f.id); continue; }
    if (!tocaEl(f, ci) || compFijo(f)) continue;
    const b = ci == cycleOf(today()) ? conBoletas(f, ci, p) : {}, cd = compDividendo(f, ci), falta = b.fuera || b.ok ? 0 : b.monto ?? (cd ? +cd.monto : +f.amount) - p.sum;
    if (falta > 0) pending.push(Object.assign({}, f, { amount: falta }));
  }
  if (ci == cycleOf(today())) {
    for (const b of boletasDe(ci)) if (b.monto && !b.pago && !b.marca) pending.push({ id: 'bo:' + b.id, name: b.nombre, amount: b.monto, cat: 'basicos' });
    // Pagado en Servipag según el correo, pero el cargo aún no aparece en la cuenta.
    for (const c of boletas().comp) if (c.fecha >= masDias(today(), -6) && cycleOf(c.fecha) == ci && !tx.some(t => t.tipo != 'ingreso' && +t.amount === c.total && t.date >= masDias(c.fecha, -1) && t.date <= masDias(c.fecha, 5))) pending.push({ id: 'sp:' + c.L[0].mid, name: 'Servipag', amount: c.total, cat: 'basicos' });
  }
  const pendSum = pending.reduce((a, f) => a + (+f.amount || 0), 0);
  const budget = [...S.cats.values()].reduce((a, c) => a + (+c.limit || 0), 0);
  const now = pd(today()), cur = cycleOf(today());
  const el = Math.min(R.days, Math.max(0, dd(R.start, now) + 1));
  const isCur = ci == cur, isPast = ci < cur;
  const variable = spent - carry;
  const proj = isPast ? spent : isCur ? carry + (el > 0 ? variable / el * R.days : 0) + pendSum : spent + pendSum;
  return { R, spent, byCat, byCard, byM, daily, budget, pending, pendSum, el, isCur, isPast, proj, fixedPaid };
}

/* ---------- render ---------- */
function render() {
  if (!API) { show('setup'); return; }
  // Sigue al ciclo de hoy (los cierres reales llegan después de conectar) hasta que se elige otro con las flechas.
  if (S.cyc == null || !S.cycSel) S.cyc = cycleOf(today());
  COMP.clear(); BOL = null;
  const ci = S.cyc, C = calc(ci);
  $('#clabel').textContent = cycName(ci);
  renderBanner();
  if (S.view == 'resumen') renderResumen(ci, C);
  if (S.view == 'movimientos') renderMovs(ci);
  if (S.view == 'cuenta') renderCuenta(ci, C);
  if (S.view == 'cuotas') renderCuotas(ci);
  if (S.view == 'estados') renderEstados();
  if (S.view == 'fijos') renderFijos();
  if (S.view == 'consumos') renderConsumos(ci);
  if (S.view == 'ajustes') renderAjustes();
}

function renderBanner() {
  const b = $('#banner'); if (!b) return;
  let h = '';
  if (!API) { b.innerHTML = ''; return; }
  if (S.err && S.err.code === 'key') h += `<div class="note bad">La clave de la app no coincide con la del servidor. Ve a <a href="#ajustes">Ajustes</a> → Desconectar y vuelve a conectar.</div>`;
  else if (S.err && !S.loaded) h += `<div class="note warn">No se pudo conectar con el servidor (${esc(S.err.message)}). Se muestran los últimos datos guardados en este teléfono.</div>`;
  if (OUT.length) h += `<div class="note warn">${OUT.length} cambio${OUT.length == 1 ? '' : 's'} pendiente${OUT.length == 1 ? '' : 's'} de enviar. Se enviarán apenas haya conexión.</div>`;
  if (S.reading) h += `<div class="note">${esc(S.reading)}</div>`;
  const pend = [...S.estados.values()].filter(e => e.estado == 'pendiente' && e.moneda != 'USD');
  if (!RO && pend.length && !S.reading && !LS.get('pdfpass', '')) h += `<div class="note warn">Hay ${pend.length} estado${pend.length == 1 ? '' : 's'} de cuenta sin leer. Guarda la <b>clave de los PDF</b> en <a href="#ajustes">Ajustes</a> para que la app los lea.</div>`;
  if (S.loaded && !S.cats.size) h += `<div class="note warn">No hay categorías. Ejecuta la función <b>instalar</b> en el script de Google.</div>`;
  b.innerHTML = h;
}

function ringSvg(p, col, label) { const r = 66, c = 2 * Math.PI * r, v = Math.min(1, p); return `<circle cx="80" cy="80" r="${r}" fill="none" stroke="var(--panel)" stroke-width="16"/><circle cx="80" cy="80" r="${r}" fill="none" stroke="${col}" stroke-width="16" stroke-linecap="round" stroke-dasharray="${(c * v).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 80 80)"/><text x="80" y="78" text-anchor="middle" style="font:700 28px 'Inter Tight';fill:var(--ink)">${label ?? Math.round(p * 100) + '%'}</text><text x="80" y="100" text-anchor="middle">${label ? 'sin límites' : 'del presupuesto'}</text>`; }
const stCol = p => p > 1 ? 'var(--bad)' : p >= .8 ? 'var(--warn)' : 'var(--pri)';

function renderResumen(ci, C) {
  const { R } = C;
  avisoPagos(ci, C);
  const left = C.isCur ? R.days - C.el + 1 : C.isPast ? 0 : R.days;
  $('#crange').textContent = `${fd(R.start)} – ${fd(R.end)} · cierra el ${fd(R.close)}` + (CY.known.has(ci) ? '' : ' (aprox.)') + ' · ' + (C.isCur ? `quedan ${left} día${left == 1 ? '' : 's'}` : C.isPast ? 'ciclo cerrado' : 'ciclo futuro');
  $('#spent').textContent = fmt(C.spent);
  const p = C.budget ? C.spent / C.budget : 0;
  $('#ring').innerHTML = C.budget ? ringSvg(p, stCol(p)) : ringSvg(0, 'var(--pri)', '—');
  $('#ofbudget').textContent = C.budget ? `de ${fmt(C.budget)} presupuestado` : 'Define límites por categoría en Ajustes';
  const rest = C.budget - C.spent - C.pendSum;
  const prev = calc(ci - 1), prevAt = prev.daily.slice(0, Math.max(1, C.el)).reduce((a, b) => a + b, 0);
  const k = [
    ['Disponible', C.budget ? fmt(C.budget - C.spent) : '—'],
    [C.isCur ? 'Por día hasta el cierre' : 'Fijos pendientes', C.isCur ? (C.budget ? fmt(Math.max(0, rest) / Math.max(1, left)) : '—') : fmt(C.pendSum)],
    ['Proyección al cierre', fmt(C.proj)],
    [C.isCur ? 'Ciclo anterior a esta altura' : 'Ciclo anterior', fmt(C.isCur ? prevAt : prev.spent)]
  ];
  $('#kpis').innerHTML = k.map(([a, b]) => `<div class="kpi"><span>${a}</span><b>${b}</b></div>`).join('');
  let note = '';
  if (C.budget) {
    const over = C.proj - C.budget;
    if (C.spent > C.budget) note = `<div class="note bad"><b>Te pasaste ${fmt(C.spent - C.budget)}</b> del presupuesto del ciclo.</div>`;
    else if (C.isCur && over > 0) note = `<div class="note warn">A este ritmo cerrarás en <b>${fmt(C.proj)}</b>, ${fmt(over)} sobre el presupuesto. Para llegar bien, gasta como máximo <b>${fmt(Math.max(0, rest) / Math.max(1, left))}</b> al día${C.pendSum ? ` (ya descontados ${fmt(C.pendSum)} de gastos fijos pendientes)` : ''}.</div>`;
    else if (C.isCur) note = `<div class="note ok">Vas bien: a este ritmo cerrarás en <b>${fmt(C.proj)}</b>, ${fmt(-over)} bajo el presupuesto.</div>`;
  }
  if (C.isCur && prevAt > 0) { const d = C.spent - prevAt; note += `<p class="sub" style="margin-top:8px">${d >= 0 ? 'Llevas ' + fmt(d) + ' más' : 'Llevas ' + fmt(-d) + ' menos'} que el ciclo anterior al día ${C.el}.</p>`; }
  $('#pace').innerHTML = note;
  // Ingresos y balance: ingresos del ciclo menos el gasto total del ciclo.
  const IN = incomeOf(ci), ing = IN.reduce((a, x) => a + x[1], 0), bal = ing - C.spent;
  $('#balkpi').innerHTML = [['Ingresos', fmt(ing), 'var(--ok)'], ['Gastos', fmt(C.spent), ''], [bal >= 0 ? 'Te sobra' : 'Te falta', fmt(Math.abs(bal)), bal >= 0 ? 'var(--ok)' : 'var(--bad)']].map(([a, b, c]) => `<div class="kpi"><span>${a}</span><b${c ? ` style="color:${c}"` : ''}>${b}</b></div>`).join('');
  const BT = {}; for (const [t, v] of IN) { const k = itype(t); BT[k] = (BT[k] || 0) + v; }
  const bt = ITIPOS.filter(([id]) => BT[id]), bm = Math.max(1, ...Object.values(BT));
  $('#inctypes').innerHTML = bt.length ? bt.map(([id, n, col]) => `<div class="brow wide"><span>${esc(n)}</span><span class="t"><i style="width:${BT[id] / bm * 100}%;background:${col}"></i></span><b>${fmt(BT[id])}</b></div>`).join('') : '<p class="muted">Sin ingresos en este ciclo. Llegan con la cartola de la cuenta, o agrégalos en Cuenta → Agregar ingreso.</p>';
  const cs = catsSorted(), mx = Math.max(1, ...Object.values(C.byCat));
  $('#strips').innerHTML = cs.length ? cs.map(c => {
    const v = C.byCat[c.id] || 0, has = conLim(c.id), l = limOf(c.id, ci), pp = l > 0 ? v / l : v > 0 && has ? 2 : 0, w = has ? Math.min(100, Math.max(0, pp * 100)) : v / mx * 100;
    const sm = has ? (v > l ? `<small class="bad">Excedido en ${fmt(v - l)}</small>` : `<small>Quedan ${fmt(l - v)} de ${fmt(l)}</small>`) : `<small>Sin límite</small>`;
    const pc = porCobrar(c.id, ci).reduce((a, x) => a + x.v, 0), pas = has && v + pc > l, w2 = Math.min(100 - w, pc / (has ? Math.max(l, 1) : mx) * 100),
      sp = pc ? `<small${pas ? ' class="warn"' : ''}>Falta por cobrar cerca de ${fmt(pc)}: ${pas ? `pasarías el tope en ${fmt(v + pc - l)}` : has ? `quedarían ${fmt(l - v - pc)}` : `llegaría a ${fmt(v + pc)}`}</small>` : '';
    return `<button class="strip" data-cat="${esc(c.id)}"><span class="nm"><span class="dot" style="background:${esc(c.color)}"></span>${esc(c.name)}</span><span class="am">${fmt(v)}</span><span class="track"><i style="width:${w}%;background:${has ? stCol(pp) : esc(c.color)}"></i>${pc && w2 > 0 ? `<i class="est" style="left:${w}%;width:${w2}%;background:${pas ? 'var(--warn)' : has ? 'var(--pri)' : esc(c.color)}"></i>` : ''}</span>${sm}${sp}</button>`;
  }).join('') : '<p class="muted">Sin categorías aún.</p>';
  const MV = movidos(ci);
  $('#movebtn').style.display = C.isPast || cs.filter(c => conLim(c.id)).length < 2 ? 'none' : '';
  $('#moved').innerHTML = MV.length ? `<p class="sub" style="margin:14px 0 6px">Movido solo en este ciclo</p>` + MV.map(x => `<div class="crow" style="grid-template-columns:minmax(0,1fr) auto;margin-top:6px"><span><b>${fmt(+x.m)}</b> de ${esc(cat(x.a).name)} a ${esc(cat(x.b).name)}</span>${C.isPast ? '' : `<button class="btn sm rw" data-unmove="${esc(x.id)}">Deshacer</button>`}</div>`).join('') : '';
  const H = []; for (let i = ci - 5; i <= ci; i++) H.push([i, calc(i).spent]);
  const hm = Math.max(1, C.budget, ...H.map(h => h[1]));
  $('#hist').innerHTML = H.map(([i, v]) => `<div class="brow"><span>${cycShort(i)}</span><span class="t"><i style="width:${v / hm * 100}%;${i == ci ? '' : 'opacity:.45'}"></i>${C.budget ? `<u style="left:${C.budget / hm * 100}%"></u>` : ''}</span><b>${fmt(v)}</b></div>`).join('');
  const T = Object.values(C.byM).sort((a, b) => b.v - a.v).slice(0, 6), tm = Math.max(1, ...T.map(t => t.v));
  $('#top').innerHTML = T.length ? T.map(t => `<div class="brow wide"><span>${esc(t.n)}</span><span class="t"><i style="width:${t.v / tm * 100}%"></i></span><b>${fmt(t.v)}</b></div>`).join('') : '<p class="muted">Sin compras en este ciclo.</p>';
  const K = Object.entries(C.byCard).sort((a, b) => b[1] - a[1]), km = Math.max(1, ...K.map(x => x[1]));
  $('#bycard').innerHTML = K.length ? K.map(([c, v]) => `<div class="brow wide"><span>${esc(c == 'manual' ? 'Ingreso manual' : cardName(c))}</span><span class="t"><i style="width:${v / km * 100}%;background:var(--pri)"></i></span><b>${fmt(v)}</b></div>`).join('') : '<p class="muted">Sin compras en este ciclo.</p>';
  renderLastStmt();
  S.burn = { C, prev }; drawBurn();
}

function lastStmt() { return [...S.estados.values()].filter(e => e.estado == 'procesado' && e.hasta && e.moneda != 'USD' && e.tipo != 'cuenta').sort((a, b) => b.hasta.localeCompare(a.hasta))[0]; }
function renderLastStmt() {
  const e = lastStmt(), el = $('#laststmt');
  if (!e) { el.innerHTML = '<p class="muted">Aún no se ha leído ningún estado de cuenta.</p>'; return; }
  const usado = e.cupo ? (e.cupoUsado || 0) / e.cupo : 0;
  const venc = Array.isArray(e.vencimientos) ? e.vencimientos : [], vm = Math.max(1, ...venc.map(v => v.monto));
  el.innerHTML = `<div class="kpis"><div class="kpi"><span>Total facturado</span><b>${fmt(e.total || 0)}</b></div><div class="kpi"><span>Pagar hasta</span><b>${fds(e.pagarHasta)}</b></div><div class="kpi"><span>Pago mínimo</span><b>${fmt(e.minimo || 0)}</b></div><div class="kpi"><span>Cupo disponible</span><b>${e.cupo ? fmt(e.cupo - (e.cupoUsado || 0)) : '—'}</b></div></div>` +
    (e.cupo ? `<p class="sub" style="margin-top:10px">Cupo usado ${Math.round(usado * 100)}% de ${fmt(e.cupo)}</p><div class="prog"><i style="width:${Math.min(100, usado * 100)}%;background:${stCol(usado)}"></i></div>` : '') +
    (venc.length ? `<p class="sub" style="margin:12px 0 6px">Cuotas que vienen según el banco</p><div class="bars">${venc.map(v => `<div class="brow"><span>${esc(v.mes.toLowerCase())}</span><span class="t"><i style="width:${v.monto / vm * 100}%;background:var(--pri)"></i></span><b>${fmt(v.monto)}</b></div>`).join('')}</div>` : '');
}

function futBars(from, n) {
  const F = []; for (let i = from; i < from + n; i++) F.push([i, live().reduce((a, t) => a + (ncuo(t) > 1 ? charge(t, i) : 0), 0)]);
  const m = Math.max(1, ...F.map(f => f[1]));
  return F.some(f => f[1]) ? F.map(([i, v]) => `<div class="brow"><span>${cycShort(i)}</span><span class="t"><i style="width:${v / m * 100}%;background:var(--pri)"></i></span><b>${fmt(v)}</b></div>`).join('') : '<p class="muted">No hay cuotas por pagar en los próximos ciclos.</p>';
}

function drawBurn() {
  const B = S.burn; if (!B || S.view != 'resumen') return;
  const C = B.C, box = $('#burn'), W = box.clientWidth || 600, H = 250, P = { l: 6, r: 112, t: 14, b: 26 };
  const n = C.R.days, cum = [], pc = []; let a = 0, b = 0;
  for (let i = 0; i < n; i++) { a += C.daily[i]; cum.push(a); b += (B.prev.daily[i] || 0); pc.push(b); }
  const showTo = C.isCur ? C.el : C.isPast ? n : 0;
  const mx = Math.max(1, C.budget, C.proj, a, b) * 1.08;
  const x = i => P.l + (W - P.l - P.r) * (n == 1 ? 0 : i / (n - 1)), y = v => P.t + (H - P.t - P.b) * (1 - v / mx);
  const path = arr => arr.map((v, i) => (i ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join(' ');
  let s = '';
  for (const g of [.25, .5, .75, 1]) { const v = mx * g / 1.08; s += `<line x1="${P.l}" x2="${W - P.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${P.l + 2}" y="${y(v) - 4}">${fmtK(v)}</text>`; }
  const labs = [];
  if (C.budget) { s += `<line x1="${x(0)}" y1="${y(0)}" x2="${x(n - 1)}" y2="${y(C.budget)}" stroke="var(--mut)" stroke-width="1.5" stroke-dasharray="5 5"/>`; labs.push([y(C.budget), 'Ritmo ideal', 'var(--mut)']); }
  s += `<path d="${path(pc)}" fill="none" stroke="var(--mut)" stroke-width="2" opacity=".45"/>`; labs.push([y(b), 'Ciclo anterior', 'var(--mut)']);
  if (showTo > 0) {
    const cc = cum.slice(0, showTo), last = cc[cc.length - 1], bad = C.budget && C.proj > C.budget;
    s += `<path d="${path(cc)} L${x(showTo - 1)} ${y(0)} L${x(0)} ${y(0)}Z" fill="var(--pri)" opacity=".08"/><path d="${path(cc)}" fill="none" stroke="var(--ink)" stroke-width="3" stroke-linejoin="round"/><circle cx="${x(showTo - 1)}" cy="${y(last)}" r="5" fill="var(--ink)"/>`;
    if (C.isCur && showTo < n) { s += `<line x1="${x(showTo - 1)}" y1="${y(last)}" x2="${x(n - 1)}" y2="${y(C.proj)}" stroke="${bad ? 'var(--bad)' : 'var(--pri)'}" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round"/>`; labs.push([y(C.proj), 'Proyección ' + fmtK(C.proj), bad ? 'var(--bad)' : 'var(--pri)']); }
    else labs.push([y(last), 'Real ' + fmtK(last), 'var(--ink)']);
  }
  labs.sort((p, q) => p[0] - q[0]); for (let i = 1; i < labs.length; i++) if (labs[i][0] - labs[i - 1][0] < 16) labs[i][0] = labs[i - 1][0] + 16;
  for (const [ly, t, c] of labs) s += `<text x="${W - P.r + 8}" y="${ly + 4}" style="fill:${c};font-weight:600">${esc(t)}</text>`;
  for (const i of [0, Math.floor((n - 1) / 2), n - 1]) { const d = new Date(C.R.start.getTime() + i * DAY); s += `<text x="${x(i)}" y="${H - 6}" text-anchor="${i == 0 ? 'start' : i == n - 1 ? 'end' : 'middle'}">${fd(d)}</text>`; }
  box.innerHTML = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Gasto acumulado del ciclo">${s}</svg>`;
  $('#burns').textContent = C.isCur ? `Hoy: ${fmt(cum[Math.max(0, showTo - 1)] || 0)}` : '';
}
const roBurn = new ResizeObserver(() => drawBurn()); roBurn.observe($('#burn'));

function txRow(t, ci) {
  const ac = compOf(ci).asCat.get(t.id);
  if (ac) { // reembolso que se resta dentro de una categoría
    const c = cat(ac), b = [esc(c.name), t.card ? esc(cardName(t.card)) : '', '<span class="chip">Reembolso</span>', t.note ? esc(t.note) : ''].filter(Boolean);
    return `<button class="row" data-tx="${esc(t.id)}"><span class="ic" style="background:${esc(c.color)}">${esc((t.merchant || '?').replace(/[^A-Za-zÁÉÍÓÚÑ]/g, '').slice(0, 2).toUpperCase() || '$')}</span><span><span class="m">${esc(t.merchant)}</span><span class="s">${b.join(' · ')}</span></span><span class="a" style="color:var(--ok)">−${fmt(+t.amount)}</span></button>`;
  }
  const inc = t.tipo == 'ingreso', c = inc ? ITMAP.get(itype(t)) : cat(t.cat), n = ncuo(t), k = ci - c0(t) + 1;
  const bits = [esc(c.name)];
  if (t.card) bits.push(esc(cardName(t.card))); else if (t.by) bits.push(esc(t.by));
  if (n > 1) bits.push(`<span class="chip">${k >= 1 && k <= n ? 'Cuota ' + k + '/' + n : n + ' cuotas'}</span>`);
  if (t.src == 'estado') bits.push('<span class="chip">Estado de cuenta</span>');
  if (t.ignore && t.src == 'cuenta') bits.push('<span class="chip">No se cuenta</span>');
  const rc = compOf(ci).red.get(t.id);
  const sp = inc || !S.boletas.size ? null : detServipag(t);
  if (sp) bits.push(`<span class="chip">Ver ${sp.L.length} cuenta${sp.L.length == 1 ? '' : 's'}</span>`);
  const mb = inc || !S.boletas.size ? '' : mesBol(bolDe(t, sp)); if (mb) bits.push(mb[0].toUpperCase() + mb.slice(1));
  if (rc) bits.push(`<span class="chip">${inc ? 'Compensa gastos' : 'Compensado ' + fmt(rc)}</span>`);
  if (t.note) bits.push(esc(t.note));
  const ini = (t.merchant || '?').replace(/[^A-Za-zÁÉÍÓÚÑ]/g, '').slice(0, 2).toUpperCase() || '$';
  return `<button class="row${t.ignore ? ' off' : ''}" data-tx="${esc(t.id)}"><span class="ic" style="background:${esc(c.color)}">${esc(ini)}</span><span><span class="m">${esc(t.merchant)}</span><span class="s">${bits.join(' · ')}</span></span><span class="a"${inc ? ' style="color:var(--ok)"' : ''}>${inc ? '+' : ''}${fmt((n > 1 ? cval(t) : +t.amount) - (inc ? 0 : rc || 0))}${rc ? `<span class="s" style="justify-content:flex-end">${inc ? fmt(rc) + ' descontado de gastos' : 'pagado ' + fmt(n > 1 ? cval(t) : +t.amount)}</span>` : n > 1 ? `<span class="s" style="justify-content:flex-end">de ${fmt(+t.amount)}</span>` : ''}</span></button>`;
}

/* ---------- cobros que se repiten ----------
   Suscripciones y seguros que se cobran todos los meses y aún no aparecen en el ciclo de hoy. Solo se informan: no suman al gasto.
   Se reconocen por el nombre (sin códigos) y un monto parecido (±20%): el último, a más tardar 40 días antes de que empiece el ciclo (los cierres se corren), y al menos otro antes. */
const CAT_REPITE = ['subs', 'seguros'];
/** Último gasto común (comprobante del correo) que de verdad salió de tus cuentas: el de otra propiedad puede pagarlo otra persona. */
const comMio = p => live().some(t => t.tipo != 'ingreso' && /COMUNIDAD|GASTOS? COMUN/.test(norm(t.merchant)) && +t.amount >= +p.monto && +t.amount <= +p.monto * 1.06 && Math.abs(dd(pd(p.fecha), pd(t.date))) <= 5);
/** Cuentas básicas que aún no se pagan en el ciclo: la boleta si ya llegó y, si no, el promedio de lo pagado en el último año.
    Solo las que se pagan todos los meses (en al menos dos de los tres ciclos anteriores). */
function basicosPorCobrar(ci) {
  if (!S.boletas.size) return [];
  const R = cycRange(ci), { L, pagos } = boletas(), out = [];
  for (const s of series(ci)) {
    const [emp, alias] = s.k.split('|'), P = pagos.filter(p => p.empresa == emp && (alias == null || (p.alias || '') == alias)), u = P[P.length - 1];
    if (emp == 'comunidad' && !P.slice(-3).some(comMio)) continue;
    if (s.pend[ci]) {
      const b = L.filter(b => b.empresa == emp && !b.pago && b.monto).pop();
      out.push({ n: s.name, v: s.pend[ci], d: b ? pd(b.due) : R.end, txt: 'Según su boleta' });
      continue;
    }
    if (!u || s.v[ci] || s.pend[ci + 1] || [1, 2, 3].filter(k => s.v[ci - k]).length < 2) continue;
    let v = 0, n = 0; for (let i = ci - 12; i < ci; i++) if (s.v[i]) { v += s.v[i]; n += s.n[i]; }
    let d = pd(u.fecha); const dia = d.getDate();
    do { const y = d.getFullYear(), m = d.getMonth() + 1; d = new Date(y, m, Math.min(dia, new Date(y, m + 1, 0).getDate())); } while (d < R.start);
    out.push({ n: s.name, v: Math.round(v / n), d: d > R.end ? R.end : d, txt: 'Promedio del último año' });
  }
  return out.sort((a, b) => a.d - b.d || b.v - a.v);
}
function porCobrar(id, ci) {
  if (id == 'basicos' && ci == cycleOf(today())) return basicosPorCobrar(ci);
  if (!CAT_REPITE.includes(id) || ci != cycleOf(today())) return [];
  const clave = m => norm(m).split(' ').filter(w => w && !/\d/.test(w) && !/^(DL|PLAY|COM|MP|MERPAGO|STOCKHOLM)$/.test(w)).filter((w, i, L) => L.indexOf(w) == i).join(' ');
  const T = live().filter(t => t.tipo != 'ingreso' && ncuo(t) == 1 && t.cat == id && +t.amount > 0 && base(t) >= ci - 4 && base(t) <= ci).sort((a, b) => b.date.localeCompare(a.date)), G = [];
  for (const t of T) {
    const k = clave(t.merchant), i = base(t);
    let g = G.find(g => g.k == k && Math.abs(g.t.amount - t.amount) <= Math.max(g.t.amount, t.amount) * .2);
    if (!g) G.push(g = { k, t, c: new Set(), mes: false });
    // Mensual: entre el último cobro y otro anterior hay meses completos (±6 días). Dos cobros anuales parecidos no cuentan.
    const n = dd(pd(t.date), pd(g.t.date)), r = n % 30.4; if (n > 20 && Math.min(r, 30.4 - r) <= 6) g.mes = true;
    g.c.add(i);
  }
  return G.filter(g => !g.c.has(ci) && g.mes && dd(pd(g.t.date), cycRange(ci).start) <= 40).map(g => {
    const d = pd(g.t.date), y = d.getFullYear(), m = d.getMonth() + 1;
    return { n: g.t.merchant.replace(/\s+\S*\d{4,}\S*/g, ''), v: +g.t.amount, card: g.t.card, d: new Date(y, m, Math.min(d.getDate(), new Date(y, m + 1, 0).getDate())) };
  }).sort((a, b) => a.d - b.d);
}
function porCobrarHtml(P, id) {
  if (!P.length) return '';
  const c = cat(id), hoy = pd(today());
  return `<div class="day">Falta por cobrar este ciclo · ${fmt(P.reduce((a, x) => a + x.v, 0))}</div>` + P.map(x => `<div class="row"><span class="ic" style="background:${esc(c.color)};opacity:.45">${esc((x.n || '').replace(/[^A-Za-zÁÉÍÓÚÑ]/g, '').slice(0, 2).toUpperCase() || '$')}</span><span><span class="m">${esc(x.n)}</span><span class="s">${x.txt ? `${x.d < hoy ? 'Tocaba pagarla' : 'Se paga'} cerca del ${fd(x.d)}` : x.d < hoy ? `Se cobra cerca del ${fd(x.d)} · aún no llega a la app` : `Se cobra cerca del ${fd(x.d)}`}${x.txt ? ' · ' + x.txt : ''}${x.card ? ' · ' + esc(cardName(x.card)) : ''}</span></span><span class="a" style="color:var(--mut)">≈ ${fmt(x.v)}</span></div>`).join('');
}

function renderMovs(ci) {
  const q = norm(S.q);
  let L = visible();
  L = q ? L.filter(t => norm(t.merchant + ' ' + (t.note || '')).includes(q)) : L.filter(t => ncuo(t) == 1 ? base(t) == ci : charge(Object.assign({}, t, { ignore: false }), ci) > 0);
  if (S.fcat) { const AC = compOf(ci).asCat; L = L.filter(t => (AC.get(t.id) || t.cat) == S.fcat); }
  L.sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
  const tot = L.filter(t => !t.ignore && (t.tipo != 'ingreso' || compOf(ci).asCat.has(t.id))).reduce((a, t) => a + (q ? +t.amount : chargeN(t, ci)), 0);
  $('#movsum').textContent = `${L.length} movimiento${L.length == 1 ? '' : 's'} · ${fmt(tot)}` + (q ? ' · búsqueda en todos los ciclos' : ` · ciclo ${cycName(ci)}`);
  let h = q ? '' : porCobrarHtml(porCobrar(S.fcat, ci), S.fcat), last = '';
  for (const t of L.slice(0, 500)) {
    if (t.date != last) { last = t.date; const d = pd(t.date); h += `<div class="day">${DIA[d.getDay()]} ${d.getDate()} de ${MESL[d.getMonth()]}</div>`; }
    h += txRow(t, ci);
  }
  $('#movs').innerHTML = h || `<div class="empty"><h3>Sin movimientos</h3><p>Pulsa Sincronizar para traer las compras o agrega un gasto a mano.</p></div>`;
}

/** Ingresos y egresos de la cuenta corriente en el ciclo. Los egresos ya están sumados en el gasto total del ciclo. */
function renderCuenta(ci, C) {
  // Movimientos de las cuentas y los ingresos anotados a mano.
  const cta = visible().filter(t => t.src == 'cuenta' || t.tipo == 'ingreso');
  const A = cta.filter(t => base(t) == ci).sort((a, b) => b.date.localeCompare(a.date) || (+a.ord || 0) - (+b.ord || 0));
  const sum = f => A.filter(f).reduce((a, t) => a + (+t.amount || 0), 0);
  const ing = A.reduce((a, t) => a + incomeN(t, ci), 0), gas = A.reduce((a, t) => a + (t.tipo != 'ingreso' || compOf(ci).asCat.has(t.id) ? chargeN(t, ci) : 0), 0), exc = sum(t => t.tipo != 'ingreso' && t.ignore);
  const CL = compOf(ci).list.filter(k => k.g || k.i);
  const accs = Object.entries(S.cfg).filter(([k]) => k.startsWith('saldo_')).map(([k, v]) => { try { return Object.assign({ c: k.slice(6) }, JSON.parse(v)); } catch (e) { return null; } }).filter(Boolean);
  $('#ctasaldo').innerHTML = accs.length ? accs.map(a => `<div class="sub">Saldo ${esc(cardName(a.c).replace(/^Cuenta/, 'cuenta'))} al ${fds(a.fecha)}</div><div class="big">${fmt(a.saldo)}</div>`).join('') : '<div class="sub">Saldo de la cuenta</div><div class="big">—</div>';
  $('#ctakpi').innerHTML = [['Ingresos del ciclo', fmt(ing)], ['Gastos de la cuenta', fmt(gas)], ['Gastos con tarjetas', fmt(C.spent - gas)], ['Ingresos menos gastos', fmt(ing - C.spent)]].map(([a, b]) => `<div class="kpi"><span>${a}</span><b>${b}</b></div>`).join('');
  $('#ctanote').innerHTML = (exc ? `<p class="sub" style="margin-top:10px">No se cuentan ${fmt(exc)} en pagos de tarjetas y traspasos entre tus cuentas: esas compras ya están sumadas en cada tarjeta.</p>` : '') +
    CL.map(k => k.p.c ? (k.i ? `<p class="sub" style="margin-top:6px"><b>${esc(k.p.n || cat(k.p.c).name)}:</b> ${fmt(k.i)} en reembolsos restados de ${esc(cat(k.p.c).name)} (gastos ${fmt(k.g)} → ${fmt(k.g - k.i)}).</p>` : '') : `<p class="sub" style="margin-top:6px"><b>${esc(k.p.n || k.p.g)}:</b> gasto ${fmt(k.g)} − transferencia ${fmt(k.i)} → ${k.g > k.i ? 'cuenta ' + fmt(k.g - k.i) + ' como gasto' : k.i > k.g ? 'queda ' + fmt(k.i - k.g) + ' como ingreso' : 'no cuenta'}${!k.i && k.g ? ' (no llegó la transferencia este ciclo)' : ''}.</p>`).join('');
  const H = []; for (let i = ci - 5; i <= ci; i++) H.push([i, cta.filter(t => base(t) == i).reduce((a, t) => a + incomeN(t, i), 0), calc(i).spent]);
  const m = Math.max(1, ...H.flatMap(h => [h[1], h[2]]));
  $('#ctahist').innerHTML = H.map(([i, a, b]) => `<div class="brow"><span>${cycShort(i)}</span><span class="t"><i style="width:${a / m * 100}%;background:var(--ok)"></i></span><b style="color:var(--ok)">${fmt(a)}</b></div><div class="brow"><span></span><span class="t"><i style="width:${b / m * 100}%"></i></span><b>${fmt(b)}</b></div>`).join('');
  let h = '', last = '';
  for (const t of A) { if (t.date != last) { last = t.date; const d = pd(t.date); h += `<div class="day">${DIA[d.getDay()]} ${d.getDate()} de ${MESL[d.getMonth()]}</div>`; } h += txRow(t, ci); }
  $('#ctalist').innerHTML = h || `<div class="empty"><h3>Sin movimientos de la cuenta en este ciclo</h3><p>Descarga la cartola en Excel desde la web del banco y súbela en <b>Movimientos → Importar movimientos</b>.</p></div>`;
}

function renderCuotas(ci) {
  const A = live().filter(t => ncuo(t) > 1 && ci - c0(t) < ncuo(t)).sort((a, b) => (c0(a) + ncuo(a)) - (c0(b) + ncuo(b)));
  const thisC = A.reduce((s, t) => s + charge(t, ci), 0);
  const debt = A.reduce((s, t) => { const k = Math.max(0, Math.min(ncuo(t), ci - c0(t) + 1)); return s + (ncuo(t) - k) * cval(t); }, 0);
  const end = A.reduce((m, t) => Math.max(m, c0(t) + ncuo(t) - 1), 0);
  $('#cuothis').textContent = fmt(thisC);
  $('#cuokpi').innerHTML = [['Compras activas', A.length], ['Deuda en cuotas futuras', fmt(debt)], ['Última cuota', end ? cycName(end) : '—'], ['Promedio próximos 3', fmt([1, 2, 3].reduce((s, j) => s + A.reduce((a, t) => a + charge(t, ci + j), 0), 0) / 3)]].map(([a, b]) => `<div class="kpi"><span>${a}</span><b>${b}</b></div>`).join('');
  $('#fut').innerHTML = futBars(ci + 1, 12);
  const e = lastStmt();
  $('#futbank').textContent = e && e.saldoCuotas ? `Según el último estado de cuenta (${fds(e.hasta)}): saldo en cuotas ${fmt(e.saldoCuotas)}.` : '';
  $('#cuolist').innerHTML = A.length ? A.map(t => { const n = ncuo(t), k = Math.max(0, Math.min(n, ci - c0(t) + 1)); return `<div>${txRow(t, ci)}<div style="padding:0 12px 12px 62px"><div class="sub">${k ? `Cuota ${k} de ${n}` : 'Aún no empieza'} · faltan ${fmt((n - k) * cval(t))} · termina en ${cycName(c0(t) + n - 1)}</div><div class="prog"><i style="width:${k / n * 100}%"></i></div></div></div>`; }).join('') : `<div class="empty"><h3>No hay compras en cuotas</h3><p>Se cargan solas desde el estado de cuenta, o puedes registrarlas a mano.</p></div>`;
}

function renderEstados() {
  const E = [...S.estados.values()].filter(e => e.estado != 'otra').sort((a, b) => String(b.hasta || b.fecha || '').localeCompare(String(a.hasta || a.fecha || '')));
  const P = { procesado: ['ok', 'Leído'], pendiente: ['pend', 'Pendiente'], error: ['bad', 'No se pudo leer'], omitido: ['pend', 'Sin leer'], clave: ['bad', 'Clave incorrecta'] };
  $('#stmts').innerHTML = E.length ? E.map(e => {
    const st = P[e.estado] || ['pend', e.estado || '—'], r = e.resumen || {};
    const cta = e.tipo == 'cuenta';
    return `<div class="stmt"><div class="top"><div><h3>${cta ? 'Cartola cuenta corriente' + (e.hasta ? ' al ' + fds(e.hasta) : '') + ' · ' + (e.banco == 'scotiabank' ? 'Scotiabank' : 'Santander') : (e.hasta ? 'Facturación del ' + fds(e.hasta) : 'Estado de cuenta ' + fds(e.fecha)) + ' · ' + esc(BANCO[e.banco || 'santander'] || e.banco)}${e.moneda == 'USD' ? ' · dólares' : ''}</h3><div class="sub">${e.desde ? 'Período ' + fds(e.desde) + ' – ' + fds(e.hasta) + ' · ' : ''}${esc(e.subject || 'Subido a mano')}</div></div><span class="pill ${st[0]}">${esc(st[1])}</span></div>` +
      (e.estado == 'procesado' && cta ? `<div class="grid"><div class="kpi"><span>Saldo final</span><b>${e.total !== '' && e.total != null ? fmt(+e.total) : '—'}</b></div><div class="kpi"><span>Ingresos</span><b>${fmt(r.ing || 0)}</b></div><div class="kpi"><span>Gastos</span><b>${fmt(r.gas || 0)}</b></div><div class="kpi"><span>No se cuentan</span><b>${fmt(r.exc || 0)}</b></div></div><p class="sub">${r.movs || 0} movimientos: ${r.conciliadas || 0} ya estaban en la app, ${r.nuevas || 0} agregados. Los pagos de tarjetas y traspasos entre tus cuentas no se cuentan.</p>` :
       e.estado == 'procesado' && e.moneda == 'USD' ? `<div class="grid"><div class="kpi"><span>Total facturado</span><b>${fmtU(e.total || 0)}</b></div><div class="kpi"><span>Pagar hasta</span><b>${fds(e.pagarHasta)}</b></div><div class="kpi"><span>Cupo disponible</span><b>${e.cupo ? fmtU(e.cupo - (e.cupoUsado || 0)) : '—'}</b></div><div class="kpi"><span>En pesos (aprox.)</span><b>${fmt((e.total || 0) * usdRate())}</b></div></div><p class="sub">${r.movs || 0} movimientos: ${r.conciliadas || 0} ya estaban en la app, ${r.nuevas || 0} agregados.</p>` :
       e.estado == 'procesado' ? `<div class="grid"><div class="kpi"><span>Total facturado</span><b>${fmt(e.total || 0)}</b></div><div class="kpi"><span>Pagar hasta</span><b>${fds(e.pagarHasta)}</b></div><div class="kpi"><span>Mínimo</span><b>${fmt(e.minimo || 0)}</b></div><div class="kpi"><span>Próximo cierre</span><b>${fds(e.proxHasta)}</b></div></div><p class="sub">${r.movs || 0} movimientos: ${r.conciliadas || 0} ya estaban en la app, ${r.nuevas || 0} agregados, ${r.cuotas || 0} en cuotas actualizados.</p>` : '') +
      ((e.estado == 'error' || e.estado == 'clave') && e.nota ? `<p class="sub" style="color:var(--bad)">${esc(e.nota)}</p>` : '') +
      (e.msgId ? `<div class="acts" style="justify-content:flex-start"><button class="btn sm" data-read="${esc(e.id)}">${e.estado == 'procesado' ? 'Volver a leer' : e.estado == 'pendiente' ? 'Leer ahora' : 'Reintentar'}</button>${e.estado == 'error' ? `<button class="btn sm" data-diag="${esc(e.id)}">Copiar texto del PDF</button>` : ''}</div>` : '') + `</div>`;
  }).join('') : `<div class="empty"><h3>Aún no hay estados de cuenta</h3><p>Pulsa Sincronizar: el servidor los busca en tu Gmail. También puedes subir un PDF.</p></div>`;
}

/* ---------- boletas y consumos ----------
   El servidor lee del correo las boletas (lo que hay que pagar) y los comprobantes de Servipag (qué cuentas incluye cada pago).
   Nada de esto suma al gasto: el gasto es siempre el movimiento del banco o la tarjeta. */
let BOL = null;
const RX_EMP = { agua: /\bAGUAS?\b/, luz: /\bLUZ\b|\bENEL\b/, gas: /METROGAS|\bGAS\b/ }, esDe = (m, b) => RX_EMP[b.empresa] ? RX_EMP[b.empresa].test(norm(m)) : hasWords(m, b.nombre);
const masDias = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return ds(d); };
/** Boletas y pagos del correo, con cada boleta cruzada con su pago. */
function boletas() {
  if (BOL) return BOL;
  const all = [...S.boletas.values()].filter(b => b.fecha && b.empresa).map(b => /^ruta-?(78|68|66)\b/.test(b.empresa) ? Object.assign({}, b, { empresa: 'rutapass', nombre: 'RutaPass', grupo: 'autopistas' }) : b), pagos = all.filter(b => b.tipo == 'pago').sort((a, b) => a.fecha.localeCompare(b.fecha));
  let L = all.filter(b => b.tipo == 'boleta').sort((a, b) => a.fecha.localeCompare(b.fecha)).map(b => Object.assign({}, b, { monto: +b.monto || 0, due: b.vence || masDias(b.fecha, 18) }));
  // La boleta que llegó sin monto se reemplaza por el aviso posterior que sí lo trae. Un gasto común del que nunca llega el monto (lo paga otro) no se lista.
  L = L.filter(b => b.monto || !L.some(x => x.monto && x.empresa == b.empresa && x.fecha >= b.fecha && x.fecha <= masDias(b.fecha, 30)));
  const alias = {}; for (const p of pagos) if (p.fecha >= masDias(today(), -365)) (alias[p.empresa] ||= new Set()).add(p.alias || '');
  const usados = new Set(), cerca = (b, f) => f >= masDias(b.fecha, -2) && f <= masDias(b.due, 60), mia = (b, p) => p.empresa == b.empresa && (b.empresa != 'comunidad' || (p.alias || '') == (b.alias || '')) && !usados.has(p.id) && cerca(b, p.fecha);
  // De la más nueva a la más antigua: si una cuenta cobra siempre lo mismo, cada boleta toma el pago de su mes.
  const R = L.slice().reverse();
  for (const b of R) { const p = pagos.find(p => b.monto && +p.monto === b.monto && mia(b, p)); if (p) { usados.add(p.id); b.pago = p; } }
  // Un pago mayor puede incluir saldo anterior o intereses; con varias líneas en la misma empresa solo vale el monto exacto.
  for (const b of R) if (!b.pago) { const p = (b.empresa == 'comunidad' || !alias[b.empresa] || alias[b.empresa].size < 2) && pagos.find(p => +p.monto >= b.monto * .98 && mia(b, p)); if (p) { usados.add(p.id); b.pago = p; } }
  // Pagada por otro medio: un cargo en tus cuentas por el mismo monto que nombra a la empresa o a un portal de pagos.
  const mov = live().filter(t => t.tipo != 'ingreso'), tomados = new Set();
  for (const b of R) if (!b.pago && b.monto) {
    // La administración suma un cargo por pagar en línea: el cargo en la cuenta puede ser algo mayor que el gasto común.
    const gc = t => b.empresa == 'comunidad' && /COMUNIDAD|GASTOS? COMUN/.test(norm(t.merchant)) && +t.amount >= b.monto && +t.amount <= b.monto * 1.06;
    const t = mov.find(t => (+t.amount === b.monto || gc(t)) && !tomados.has(t.id) && cerca(b, t.date) && (esDe(t.merchant, b) || /SERVIPAG|WEBPAY|KHIPU|UNIRED|SENCILLITO|AUTOPISTA|COMUNIDAD|PAGO|TAG/.test(norm(t.merchant))));
    if (t) { tomados.add(t.id); b.pago = { fecha: t.date, cta: true }; }
  }
  for (const b of L) b.marca = +marcas(cycleOf(b.due))['bo:' + b.id] || 0;
  // Comprobantes completos de Servipag, para reconocer el cargo en la cuenta.
  const comp = new Map(); for (const p of pagos) if (p.via == 'servipag') { if (!comp.has(p.mid)) comp.set(p.mid, { fecha: p.fecha, total: 0, L: [] }); const c = comp.get(p.mid); c.total += +p.monto || 0; c.L.push(p); }
  return BOL = { L, pagos, comp: [...comp.values()], banco: all.filter(b => b.tipo == 'comprobante' && +b.monto > 0).sort((a, b) => a.fecha.localeCompare(b.fecha)) };
}
/** Comprobante del banco por el dividendo de este ciclo. El monto en pesos cambia cada mes con la UF, por eso se acepta una diferencia. */
function compDividendo(f, ci) {
  if (!/\bDIVIDENDO\b|\bHIPOTEC/.test(norm((f.name || '') + ' ' + (f.match || ''))) || compFijo(f)) return null;
  return boletas().banco.filter(b => b.empresa == 'dividendo' && cycleOf(b.fecha) == ci && Math.abs(+b.monto - +f.amount) <= .15 * +f.amount).pop() || null;
}
/** Boletas que se muestran en los pagos de un ciclo: las que vencen en él y, en el actual, las atrasadas de hasta 45 días. */
function boletasDe(ci) {
  const cur = cycleOf(today()), ini = ds(cycRange(ci).start);
  return boletas().L.filter(b => { const i = cycleOf(b.due), ok = b.pago || b.marca; return i == ci ? ci >= cur || ok : ci == cur && i < ci && !ok && b.due >= masDias(today(), -45) && b.due < ini; });
}
/** Lo que cubre un comprobante de Servipag que pagó este movimiento (mismo total, el banco puede fecharlo unos días después). */
function detServipag(t) {
  if (t.tipo == 'ingreso' || ncuo(t) > 1) return null;
  const C = boletas().comp.filter(c => c.total === +t.amount && t.date >= masDias(c.fecha, -1) && t.date <= masDias(c.fecha, 5));
  return C.find(c => c.L.length > 1) || (/SERVIPAG/.test(norm(t.merchant)) && C[0]) || null;
}
/** Meses en que se emitieron estas boletas: "boleta de diciembre" o "boletas de noviembre y diciembre". */
function mesBol(B) {
  const M = [...new Set(B.map(b => b.fecha.slice(0, 7)))].sort().map(k => MESL[+k.slice(5) - 1]);
  return M.length ? `boleta${B.length > 1 ? 's' : ''} de ${M.length > 1 ? M.slice(0, -1).join(', ') + ' y ' : ''}${M[M.length - 1]}` : '';
}
/** Boletas que pagó un movimiento: las de su comprobante de Servipag o el gasto común. */
function bolDe(t, sp) {
  const L = boletas().L;
  if (sp) return L.filter(b => sp.L.includes(b.pago));
  return /COMUNIDAD|GASTOS? COMUN/.test(norm(t.merchant)) ? L.filter(b => b.empresa == 'comunidad' && b.pago && b.monto && +t.amount >= b.monto && +t.amount <= b.monto * 1.06 && Math.abs(dd(pd(b.pago.fecha), pd(t.date))) <= 5).slice(-1) : [];
}
/** Un pago de la lista que ya está representado por boletas: se quita (gasto común, una empresa) o se rebaja (el total estimado de Servipag). */
function conBoletas(f, ci, p) {
  const B = boletasDe(ci), k = (f.name || '') + ' ' + (f.match || ''), N = norm(k);
  if (/SERVIPAG/.test(N)) {
    const pag = Math.max(p.sum, boletas().pagos.filter(x => x.via == 'servipag' && cycleOf(x.fecha) == ci).reduce((a, x) => a + (+x.monto || 0), 0));
    if (p.ok || pag >= .8 * +f.amount) return { ok: true };
    const pend = B.filter(b => !b.pago && !b.marca && b.empresa != 'comunidad').reduce((a, b) => a + b.monto, 0), queda = Math.round(+f.amount - pag - pend);
    return pend || pag > p.sum ? (queda < .1 * +f.amount ? { fuera: true } : { monto: queda }) : {};
  }
  return B.some(b => b.monto && (b.empresa == 'comunidad' ? /COMUNIDAD|GASTOS? COMUN/.test(N) : esDe(k, b))) ? { fuera: true } : {};
}
const nomBol = b => b.nombre + (b.alias && b.empresa == 'comunidad' ? ' · ' + b.alias : '');

const GRUPOS = [['casa', 'Casa'], ['telefonos', 'Teléfonos e internet'], ['autopistas', 'Autopistas'], ['otros', 'Otros pagos en Servipag']];
/** Una serie por cuenta: lo pagado en cada ciclo y, aparte, lo que falta pagar. */
function series(ci) {
  const { L, pagos } = boletas(), M = new Map(), cur = cycleOf(today());
  // Un gasto común del que solo llegan recibos (sin boleta con monto) lo paga otra persona: no es un consumo tuyo.
  const mios = new Set(L.filter(b => b.empresa == 'comunidad' && b.monto).map(b => b.alias || ''));
  const AL = {}; for (const b of pagos) if (b.alias && (b.empresa != 'comunidad' || mios.has(b.alias))) (AL[b.empresa] ||= new Set()).add(b.alias);
  const varias = e => AL[e] && AL[e].size > 1;
  const de = b => { const k = b.empresa + (varias(b.empresa) ? '|' + (b.alias || '') : ''); if (!M.has(k)) M.set(k, { k, grupo: b.grupo || 'otros', name: b.nombre + (varias(b.empresa) && b.alias ? ' · ' + b.alias : ''), v: {}, n: {}, pend: {}, bol: {} }); return M.get(k); };
  const con = new Set(pagos.map(p => p.empresa));
  for (const p of pagos) { if (p.empresa == 'comunidad' && !mios.has(p.alias || '')) continue; const s = de(p), i = cycleOf(p.fecha); s.v[i] = (s.v[i] || 0) + (+p.monto || 0); s.n[i] = (s.n[i] || 0) + 1; }
  for (const b of L) {
    if (!b.monto) continue;
    if (b.pago && pagos.includes(b.pago) && (b.empresa != 'comunidad' || mios.has(b.pago.alias || ''))) { const s = de(b.pago), j = cycleOf(b.pago.fecha); (s.bol[j] ||= []).push(b); }
    const i = cycleOf(b.due);
    // Empresa que no pasa por Servipag: vale la boleta. Las demás ya están contadas en su pago.
    if (!con.has(b.empresa) && (b.pago || b.marca || i < cur - 1)) { const s = de(b); s.v[i] = (s.v[i] || 0) + b.monto; s.n[i] = (s.n[i] || 0) + 1; }
    else if (!b.pago && b.due >= masDias(today(), -45)) {
      // Con varias líneas en la misma empresa, la boleta es de la que pagó un monto más parecido la última vez.
      const c = varias(b.empresa) ? pagos.filter(p => p.empresa == b.empresa).slice(-6).sort((x, y) => Math.abs(x.monto - b.monto) - Math.abs(y.monto - b.monto))[0] : b;
      const s = de(Object.assign({}, b, { alias: c.alias })), j = Math.max(i, cur); s.pend[j] = (s.pend[j] || 0) + b.monto;
    }
  }
  return [...M.values()].filter(s => { for (let i = ci - 12; i <= ci; i++) if (s.v[i] || s.pend[i]) return true; return false; }).map(s => {
    const first = Math.min(...Object.keys(s.v).concat(Object.keys(s.pend)).map(Number)), a = Math.max(first, ci - 6);
    let t = 0; for (let i = a; i < ci; i++) t += s.v[i] || 0;
    const prev = []; for (let i = a; i < ci; i++) if (s.v[i]) prev.push(s.v[i] / s.n[i]);
    const now = (s.v[ci] || 0) + (s.pend[ci] || 0), tip = prev.length ? prev.reduce((x, y) => x + y, 0) / prev.length : 0;
    return Object.assign(s, { now, prom: ci > a ? t / (ci - a) : 0, sube: prev.length >= 3 && (s.n[ci] || 0) + (s.pend[ci] ? 1 : 0) == 1 && now > tip * 1.3 && now - tip > 4000 ? now - tip : 0, tip });
  });
}
/** Columnas de 13 ciclos. Al tocar o pasar por una, su mes y monto aparecen arriba. */
function columnas(val, pend, ci, chica) {
  const I = []; for (let i = ci - 12; i <= ci; i++) I.push([i, val(i), pend(i)]);
  const m = Math.max(1, ...I.map(x => x[1] + x[2])), txt = ([i, v, p]) => `${cycName(i)}: ${fmt(v + p)}` + (p ? ` (${fmt(p)} por pagar)` : '');
  return `<div class="colbox"><p class="rd sub" aria-live="polite">${esc(txt(I[12]))}</p><div class="cols${chica ? ' chica' : ''}">${I.map((x, n) => `<button type="button" class="col${n == 12 ? ' on' : ''}" data-rd="${esc(txt(x))}" aria-label="${esc(txt(x))}"><span class="cb">${x[2] ? `<i class="pe" style="height:${x[2] / m * 100}%"></i>` : ''}${x[1] ? `<i style="height:${x[1] / m * 100}%"></i>` : ''}</span><small>${chica && n % 3 ? '' : MES[x[0] % 12]}</small></button>`).join('')}</div></div>`;
}
function renderConsumos(ci) {
  const A = series(ci), R = $('#consumos');
  $('#cons-t').textContent = 'Consumos de ' + cycName(ci).toLowerCase();
  if (!A.length) { $('#cons-g').innerHTML = ''; $('#cons-tab').innerHTML = ''; R.innerHTML = `<div class="empty"><h3>Aún no hay consumos</h3><p>Salen de las boletas y de los comprobantes de Servipag que llegan a tu Gmail. Toca Sincronizar: la primera vez el historial se lee por partes.</p></div>`; return; }
  const B = A.flatMap(s => s.bol[ci] || []), sum = (i, k) => A.reduce((a, s) => a + (s[k][i] || 0), 0), now = A.reduce((a, s) => a + s.now, 0), pend = sum(ci, 'pend');
  let n = 0, t = 0; for (let i = ci - 6; i < ci; i++) { const v = sum(i, 'v'); if (v) { n++; t += v; } }
  const prom = n ? t / n : 0, ano = sum(ci - 12, 'v'), dif = (a, b) => b ? `${a >= b ? '+' : '−'}${Math.round(Math.abs(a - b) / b * 100)}%` : '—', cur = ci == cycleOf(today());
  R.innerHTML = `<div class="sub">${cur ? 'Lo que llevas, con las boletas por pagar' : 'Total del ciclo'}</div><div class="big">${fmt(now)}</div>` +
    `<div class="kpis" style="margin:12px 0">${[['Promedio de 6 meses', fmt(prom)], ['Mismo mes del año pasado', ano ? fmt(ano) : '—'], ['Por pagar', fmt(pend)], [cur ? 'Contra el promedio, hasta hoy' : 'Contra el promedio', dif(now, prom)]].map(([a, b]) => `<div class="kpi"><span>${a}</span><b>${b}</b></div>`).join('')}</div>` +
    A.filter(s => s.sube).sort((a, b) => b.sube - a.sube).map(s => `<div class="note warn" style="margin-bottom:8px"><b>${esc(s.name)} subió:</b> ${fmt(s.now)}, ${fmt(s.sube)} más que lo habitual (${fmt(s.tip)}).</div>`).join('') +
    columnas(i => sum(i, 'v'), i => sum(i, 'pend'), ci) + `<p class="sub" style="margin-top:8px">Barra rayada: boletas que faltan por pagar. Estos montos ya están dentro del pago en tu cuenta o tarjeta: no se suman otra vez a tus gastos.</p>` +
    (B.length ? `<p class="sub" style="margin-top:8px">Se cuentan en el ciclo en que pagas: lo pagado en ${cycName(ci).toLowerCase()} incluye ${mesBol(B)}.</p>` : '');
  $('#cons-g').innerHTML = GRUPOS.map(([g, n]) => {
    const L = A.filter(s => s.grupo == g).sort((a, b) => b.prom - a.prom || b.now - a.now); if (!L.length) return '';
    return `<div class="card"><div class="head"><h2>${n}</h2><b>${fmt(L.reduce((a, s) => a + s.now, 0))}</b></div>` + L.map(s => {
      const a = s.v[ci - 12], bits = [mesBol(s.bol[ci] || []), s.prom ? 'promedio ' + fmt(s.prom) : '', a ? `hace un año ${fmt(a)}` : '', s.n[ci] > 1 ? `${s.n[ci]} pagos en este ciclo` : ''].filter(Boolean).join(' · ');
      return `<div class="cons"><div class="ch"><b>${esc(s.name)}</b><b>${s.now ? fmt(s.now) : 'Sin pagos aún'}</b></div><p class="sub">${esc(bits)}</p>${columnas(i => s.v[i] || 0, i => s.pend[i] || 0, ci, true)}</div>`;
    }).join('') + '</div>';
  }).join('');
  const I = []; for (let i = ci; i >= ci - 12; i--) I.push(i);
  $('#cons-tab').innerHTML = `<table class="tabla"><thead><tr><th>Cuenta</th>${I.map(i => `<th>${cycShort(i)}</th>`).join('')}</tr></thead><tbody>${A.map(s => `<tr><th>${esc(s.name)}</th>${I.map(i => { const v = (s.v[i] || 0) + (s.pend[i] || 0); return `<td>${v ? fmt(v) : '—'}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`;
}

/* ---------- pagos del ciclo ----------
   Checklist: las tarjetas salen de los estados de cuenta (monto y vencimiento) y el resto, de los gastos fijos. Se marca solo lo que
   ya aparece pagado en las cuentas; lo demás se marca a mano y queda en Config (pagos_AAAA-MM). */
const pagoKey = ci => 'pagos_' + mk(ci);
const marcas = ci => { try { return JSON.parse(S.cfg[pagoKey(ci)] || '{}') || {}; } catch (e) { return {}; } };
/** Fecha en que toca un gasto fijo dentro del ciclo, o '' si ese mes no corresponde (p. ej. contribuciones). */
function tocaEl(f, ci) {
  const R = cycRange(ci), y = i => Math.floor(i / 12), m = i => i % 12 + 1;
  const ds2 = [ci - 1, ci].map(i => `${y(i)}-${pad(m(i))}-${pad(Math.min(+f.day || 1, dim(y(i), m(i))))}`);
  const d = ds2.find(x => pd(x) >= R.start && pd(x) < R.close) || ds2[1];
  return !f.meses || String(f.meses).split(',').includes(String(+d.slice(5, 7))) ? d : '';
}
/** Quién devuelve un gasto fijo, si está en los pagos compensados. */
const compFijo = f => comps().find(p => p.g && hasWords(f.match, p.g));
/** Lo pagado de un gasto fijo entre los movimientos del ciclo. Se da por pagado al llegar al 80% del monto esperado. */
function pagado(f, L) {
  const P = L.filter(t => t.fixedId == f.id || (f.match && hasWords(t.merchant, f.match))), sum = P.reduce((a, t) => a + (+t.amount || 0), 0);
  return { sum, ok: sum > 0 && sum >= .8 * (+f.amount || 0), date: P.map(t => t.date).sort().pop() || '' };
}
const delCiclo = ci => live().filter(t => t.tipo != 'ingreso' && base(t) == ci);
function listaPagos(ci) {
  const M = marcas(ci), cur = cycleOf(today()), out = [], porTarjeta = new Map();
  for (const e of S.estados.values()) {
    if (e.tipo == 'cuenta' || !e.pagarHasta || (e.estado != 'procesado' && !(+e.total > 0))) continue; // uno ya leído que espera volver a leerse sigue valiendo
    const k = [e.banco || 'santander', e.tarjeta, e.moneda || 'CLP'].join('|'); if (!porTarjeta.has(k)) porTarjeta.set(k, []); porTarjeta.get(k).push(e);
  }
  const egr = visible().filter(t => t.src == 'cuenta' && t.tipo != 'ingreso');
  for (const [k, L] of porTarjeta) {
    const [banco, tarjeta, moneda] = k.split('|'), name = 'Tarjeta ' + (BANCO[banco] || banco) + (moneda == 'USD' ? ' (dólares)' : ''), sub = '••' + tarjeta;
    L.sort((a, b) => a.pagarHasta.localeCompare(b.pagarHasta));
    const e = L.filter(x => cycleOf(x.pagarHasta) == ci).pop();
    if (e) {
      if (!(+e.total > 0)) continue;
      const lim = ds(new Date(pd(e.pagarHasta).getTime() + 20 * DAY));
      const p = egr.find(t => t.date > e.hasta && t.date <= lim && (moneda == 'USD' ? /DIVISAS/i.test(t.merchant) : +t.amount === +e.total && (/^Pago de tarjeta/.test(t.note || '') || CTA_TARJETA.test(t.merchant) || /TARJETA/i.test(t.merchant))));
      const cb = !p && boletas().banco.find(b => b.empresa == (moneda == 'USD' ? 'tarjeta-usd' : 'tarjeta') && String(b.alias).padStart(4, '0') == tarjeta && b.fecha > e.hasta && b.fecha <= lim && +b.monto >= +e.total);
      out.push({ key: 'tc:' + k, name, sub, due: e.pagarHasta, real: true, correo: !!cb, amount: moneda == 'USD' ? Math.round(e.total * usdRate()) : +e.total, txt: moneda == 'USD' ? fmtU(+e.total) : '', hecho: p ? p.date : cb ? cb.fecha : '' });
    } else if (ci == cur && moneda != 'USD') {
      const u = L[L.length - 1], i = mi(u.pagarHasta) + 1;
      if (cycleOf(u.pagarHasta) < ci && cycleOf(u.pagarHasta) >= ci - 2) out.push({ key: 'tc:' + k, name, sub, due: `${mk(i)}-${pad(Math.min(+u.pagarHasta.slice(8), dim(Math.floor(i / 12), i % 12 + 1)))}`, falta: true, amount: 0 });
    }
  }
  const L = delCiclo(ci);
  for (const f of S.fixed.values()) {
    const due = tocaEl(f, ci); if (!due) continue;
    const p = pagado(f, L), c = compFijo(f);
    const cd = p.ok ? null : compDividendo(f, ci);
    if (ci < cur && !p.ok && !cd && !M[f.id]) continue; // en un ciclo cerrado solo se muestra lo que se pagó
    const b = conBoletas(f, ci, p);
    if (b.fuera) continue; // ya están sus boletas en la lista
    out.push({ key: f.id, fix: f.id, name: f.name, due, amount: b.monto ?? (cd ? +cd.monto : +f.amount || 0), resto: b.monto != null && !M[f.id], correo: (!!b.ok || !!cd) && !p.ok, auto: !!f.auto, parcial: !p.ok && !cd && b.monto == null && p.sum, hecho: p.ok ? p.date : cd ? cd.fecha : '', comp: c ? c.i : '' });
  }
  for (const b of boletasDe(ci)) out.push({ key: 'bo:' + b.id, name: nomBol(b), due: b.due, real: !!b.vence, boleta: true, amount: b.monto || (b.pago && +b.pago.monto) || 0, marca: b.marca, hecho: b.pago ? b.pago.fecha : '', correo: !!(b.pago && !b.pago.cta),
    otra: !b.pago && boletas().L.some(x => x.empresa == b.empresa && x.alias == b.alias && x.fecha > b.fecha) });
  return out.map(x => Object.assign(x, { marca: x.marca || M[x.key] || 0, listo: !!(x.hecho || x.marca || M[x.key] || x.correo) })).sort((a, b) => a.listo - b.listo || a.due.localeCompare(b.due) || b.amount - a.amount);
}
const cuando = d => { const n = dd(pd(today()), pd(d)); return n == 0 ? 'hoy' : n == 1 ? 'mañana' : n > 1 ? `en ${n} días` : ''; };
function renderFijos() {
  const ci = S.cyc, L = listaPagos(ci), F = L.filter(x => !x.listo), falta = F.reduce((a, x) => a + x.amount, 0);
  $('#pagos-t').textContent = 'Pagos de ' + cycName(ci).toLowerCase();
  $('#pagos-s').innerHTML = L.length ? `<b>${L.length - F.length} de ${L.length}</b> listos` + (F.length ? ` · faltan <b>${fmt(falta)}</b>` : ' · no queda nada por pagar') : '';
  $('#pagos-p').style.width = L.length ? (L.length - F.length) / L.length * 100 + '%' : '0';
  $('#fixlist').innerHTML = L.map(x => {
    const venc = !x.listo && x.due < today();
    const det = x.hecho ? `Pagado el ${fd(pd(x.hecho))}, según ${x.correo ? 'el correo' : 'tu cuenta'}` : x.correo ? 'Pagado, según los comprobantes de Servipag' : x.marca ? `Marcado por ti el ${fd(new Date(+x.marca))}`
      : (x.real ? (venc ? 'Venció el ' : 'Vence el ') : x.falta || x.boleta ? 'Vence cerca del ' : x.auto ? (venc ? 'Se descontaba solo el ' : 'Se descuenta solo el ') : venc ? 'Tocaba el ' : 'Toca el ') + fd(pd(x.due)) + (cuando(x.due) ? ' · ' + cuando(x.due) : '');
    const mas = [x.falta && !x.listo ? 'Aún no llega su estado de cuenta: revisa el monto en el banco' : '', x.parcial && !x.listo ? `Ya pagaste ${fmt(x.parcial)}` : '', x.comp ? 'Lo devuelve ' + x.comp : '', x.resto ? 'Estimado de las cuentas que aún no tienen boleta' : '', x.boleta && !x.listo && !x.amount ? 'Llegó la boleta: el monto está en el PDF del correo' : '', x.boleta && !x.listo && !x.real && x.amount ? 'El vencimiento exacto está en la boleta' : '', x.otra ? 'Llegó una boleta más nueva: revisa si ya incluye esta' : ''].filter(Boolean).join(' · ');
    return `<div class="crow pago${x.listo ? ' listo' : ''}"><input type="checkbox" data-pago="${esc(x.key)}" aria-label="${esc(x.name)} pagado"${x.listo ? ' checked' : ''}${x.hecho || (x.correo && !x.marca) || RO ? ' disabled' : ''}><span><b>${esc(x.name)}</b>${x.sub ? ` <span class="sub">${esc(x.sub)}</span>` : ''}<div class="kw"${venc && x.real ? ' style="color:var(--bad)"' : ''}>${esc(det)}</div>${mas ? `<div class="kw">${esc(mas)}</div>` : ''}</span><span class="m"><b>${x.falta ? 'Por ver' : x.txt ? x.txt : x.amount ? fmt(x.amount) : 'Por ver'}</b>${x.fix ? `<button class="btn sm" data-fix="${esc(x.fix)}">Editar</button>` : ''}</span></div>`;
  }).join('') || `<div class="empty"><h3>Nada por pagar todavía</h3><p>Las tarjetas aparecen solas cuando llega su estado de cuenta. Agrega tus cuentas de cada mes para no olvidar ninguna.</p></div>`;
  const otros = [...S.fixed.values()].filter(f => !tocaEl(f, ci));
  $('#pagos-o').innerHTML = otros.length ? `<p class="sub" style="margin:14px 0 6px">No tocan en este ciclo</p>` + otros.map(f => `<div class="crow" style="grid-template-columns:minmax(0,1fr) auto;margin-top:6px"><span><b>${esc(f.name)}</b><div class="kw">${esc(String(f.meses).split(',').map(m => MESL[m - 1]).join(', '))}</div></span><button class="btn sm" data-fix="${esc(f.id)}">Editar</button></div>`).join('') : '';
  $('#sugbtn').style.display = sugeridos().some(s => s.si || !S.fixed.size) ? '' : 'none';
}
/** Aviso en el Resumen: pagos sin marcar que vencen dentro de una semana o ya pasaron. */
function avisoPagos(ci, C) {
  const L = C.isCur ? listaPagos(ci).filter(x => !x.listo && dd(pd(today()), pd(x.due)) <= 7) : [];
  $('#paynote').innerHTML = L.length ? `<a class="note warn" href="#fijos" style="display:block;color:inherit;text-decoration:none"><b>${L.length == 1 ? 'Te falta 1 pago' : `Te faltan ${L.length} pagos`}</b> para los próximos días: ${L.slice(0, 3).map(x => `${esc(x.name)} (${fd(pd(x.due))})`).join(', ')}${L.length > 3 ? ` y ${L.length - 3} más` : ''}. <u>Ver lista</u></a>` : '';
}
/** Pagos que se repiten cada mes en tus cuentas y tarjetas y que aún no están en la lista. */
const CAT_CUENTAS = ['dividendo', 'basicos', 'colegio', 'universidad', 'contribuciones'];
function sugeridos() {
  const cur = cycleOf(today()), G = new Map(), F = [...S.fixed.values()], out = [];
  for (const t of live()) {
    if (t.tipo == 'ingreso' || ncuo(t) > 1 || !(+t.amount > 0)) continue;
    const i = base(t); if (i < cur - 3 || i >= cur) continue;
    const k = norm(t.merchant).replace(/^TRANSFERENCIA A /, ''), deCta = t.src == 'cuenta';
    if (/GIRO|COMISION|COM MANTENCION|TARJETA/.test(k) || (!CAT_CUENTAS.includes(t.cat) && (!deCta || /^Transferencia/i.test(t.merchant)))) continue;
    if (!G.has(k)) G.set(k, { k, t, c: new Map(), off: [] });
    const g = G.get(k); g.c.set(i, (g.c.get(i) || 0) + +t.amount); g.off.push(+t.date.slice(8) >= 22 ? +t.date.slice(8) - 31 : +t.date.slice(8)); // fin de mes se cuenta como antes del día 1
    if (t.date > g.t.date) g.t = t;
  }
  for (const g of G.values()) {
    if (!g.c.has(cur - 1) || g.c.size < 2 || F.some(f => f.match && hasWords(g.k, f.match))) continue;
    const V = [...g.c.values()], ult = g.c.get(cur - 1), prom = V.reduce((a, b) => a + b, 0) / V.length, igual = V.every(v => Math.abs(v - ult) <= ult * .05);
    const off = g.off.sort((a, b) => a - b)[Math.floor(g.off.length / 2)], p = comps().find(x => x.g && hasWords(g.k, x.g));
    const name = p && p.n ? p.n : /HIPOTEC/.test(g.k) ? 'Dividendo' : /SERVIPAG/.test(g.k) ? 'Cuentas en Servipag' : /COMUNIDAD|GASTO COMUN/.test(g.k) ? 'Gasto común' : /CONSUMO/.test(g.k) ? 'Crédito de consumo' : /SEG VIDA/.test(g.k) ? 'Seguro de vida' : g.t.merchant.replace(/^(Transferencia a|PAC|PAGO EN LINEA)\s+/i, '').replace(/ SPA$/i, '').replace(/[A-ZÁÉÍÓÚÑ]{4,}/g, w => w[0] + w.slice(1).toLowerCase());
    out.push({ name, amount: igual ? ult : Math.round(prom / 1000) * 1000, day: off > 0 ? off : off + 31, cat: S.cats.has(g.t.cat) ? g.t.cat : 'otros', match: g.k, auto: /^(PAC|PAGO CUOTA CREDITO)\b/.test(g.k) ? '1' : '', si: true });
  }
  const falta = (rx, o) => { if (!F.some(f => rx.test(norm(f.name)))) out.push(Object.assign({ amount: 0, match: '', auto: '' }, o, { cat: S.cats.has(o.cat) ? o.cat : 'otros' })); };
  if (F.length || out.length) {
    falta(/ISAPRE|FONASA/, { name: 'Isapre', day: 10, cat: 'isapre' });
    falta(/CONTRIBUCION/, { name: 'Contribuciones', day: 30, cat: 'contribuciones', meses: '4,6,9,11' });
    falta(/PERMISO|PATENTE/, { name: 'Permiso de circulación', day: 31, cat: 'contribuciones', meses: '3' });
  }
  return out.sort((a, b) => !!b.si - !!a.si || b.amount - a.amount);
}
function renderAjustes() {
  const sel = $('#cfg-close');
  if (!sel.options.length) sel.innerHTML = Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">Día ${i + 1}</option>`).join('');
  if (!S.cfgDirty) {
    sel.value = String(+S.cfg.closeDay || 24); $('#cfg-usd').value = +S.cfg.usd || 950; $('#cfg-mails').value = S.cfg.alertEmails || '';
    const cs = [...new Set(visible().map(t => t.card).filter(Boolean))].sort();
    $('#cfg-cards').innerHTML = cs.map(c => `<label>Nombre de la ${isCta(c) ? 'cuenta' : 'tarjeta'} terminada en ${esc(isCta(c) ? c.slice(3) : c)}<input class="f" data-c="${esc(c)}" value="${esc(cards()[c] || '')}" placeholder="Ej: Titular, Adicional"></label>`).join('');
  }
  if (!S.devDirty) { $('#dv-name').value = LS.get('me', ''); $('#dv-pdfpass').value = LS.get('pdfpass', ''); }
  $('#lastsync').textContent = S.cfg.lastSync ? `Última revisión de Gmail en el servidor: ${new Date(+S.cfg.lastSync).toLocaleString('es-CL')} (se revisa cada 15 minutos).` : '';
  let av = []; try { av = JSON.parse(S.cfg.avisos || '[]').filter((a, i, L) => !L.slice(0, i).some(b => b.t == a.t && b.x == a.x)); } catch (e) {}
  if ($('#avisos')) $('#avisos').innerHTML = av.slice().reverse().map(a => `<div class="crow" style="grid-template-columns:1fr auto"><span><b>${esc(a.x)}</b><div class="kw">${esc(new Date(+a.t).toLocaleString('es-CL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }))}</div></span><span class="pill ${a.r == 'ok' ? 'ok' : 'pend'}">${a.r == 'ok' ? 'Leído' : 'No es movimiento'}</span></div>`).join('') || '<p class="muted">Aún no hay avisos registrados.</p>';
  renderComp();
  $('#catlist').innerHTML = catsSorted().map(c => `<div class="crow"><span class="dot" style="background:${esc(c.color)}"></span><span><b>${esc(c.name)}</b><div class="kw">${esc(c.kw || 'Sin palabras clave')}</div></span><span style="font-weight:600">${+c.limit ? fmt(+c.limit) : 'Sin límite'}</span><button class="btn sm" data-ecat="${esc(c.id)}">Editar</button></div>`).join('') || '<p class="muted">Sin categorías.</p>';
}

/* ---------- estados de cuenta ---------- */
/** Convierte el PDF que entrega el servidor en bytes. Acepta base64 (normal o "url") y también la lista de
    números separados por coma que produce el servicio de Gmail de Apps Script. */
function b64bytes(data) {
  if (Array.isArray(data)) return Uint8Array.from(data, n => n & 255);
  const t = String(data || '').trim();
  if (/^-?\d+(,-?\d+)*$/.test(t)) return Uint8Array.from(t.split(','), n => +n & 255);
  let b = t.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  b += '==='.slice((b.length + 3) % 4);
  let s;
  try { s = atob(b); } catch (e) { throw new Error('El servidor entregó el PDF en un formato desconocido (empieza con "' + t.slice(0, 24) + '", ' + t.length + ' caracteres). Actualiza Code.gs en Apps Script.'); }
  const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u;
}
if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

async function readStatement(e) {
  if (typeof Statement === 'undefined' || !window.pdfjsLib) throw new Error('No se pudo cargar el lector de PDF. Revisa la conexión.');
  S.tried.add(e.id);
  const fail = (estado, nota) => put('Estados', { id: e.id, estado, nota, updated: Date.now() });
  let r;
  try {
    const j = await call('pdf', { id: e.id });
    r = await Statement.read(b64bytes(j.data), LS.get('pdfpass', ''));
    // Un correo de cartolas puede traer también la de otras cuentas (Cuentamática, vista): se deja de lado sin error.
    if (e.tipo == 'cuenta' && r.kind != 'cuenta') { put('Estados', { id: e.id, estado: 'otra', nota: 'No es la cartola de la cuenta corriente', updated: Date.now() }); return Object.assign(r, { movs: r.movs || [] }); }
    if (!r.ok) throw Object.assign(new Error('El PDF no tiene el formato esperado (' + (!r.hasta ? 'no encontré la fecha de cierre' : 'no encontré movimientos') + ', ' + (r._lines || []).length + ' líneas de texto)'), { code: 'format' });
    if (r.kind == 'cuenta') cartolaEstado(e.id, r); else reconcile(e.id, r);
  } catch (err) {
    // Sin conexión o clave mala: se reintenta después. Cualquier otro error queda anotado y no se reintenta solo.
    if (err.code == 'password') fail('clave', 'La clave de los PDF no abre este archivo');
    else if (err.code != 'net' && err.code != 'key') fail('error', String(err.message || err).slice(0, 200));
    throw err;
  }
  return r;
}

/** Cruza el estado de cuenta con los movimientos: marca los que ya estaban, agrega los que faltan y actualiza las cuotas. */
function reconcile(id0, r, extra) {
  // Santander define el ciclo. Para otros bancos, sus cuotas se cobran en el ciclo de Santander que contiene su fecha de cierre,
  // y sus compras simples se cuentan por su fecha (sin fijar ciclo).
  const own = (r.banco || 'santander') == 'santander';
  const ci = own ? mi(r.hasta) : cycleOf(r.hasta), cycKey = own ? mk(ci) : '';
  // El mismo estado de cuenta puede llegar dos veces (desde Gmail y subido a mano): se unen en uno solo.
  const group = [S.estados.get(id0) || { id: id0 }].concat([...S.estados.values()].filter(x => x.id != id0 && x.tipo != 'cuenta' && (x.moneda || 'CLP') == (r.moneda || 'CLP') && (x.banco || 'santander') == (r.banco || 'santander') &&
    (x.hasta == r.hasta || (!x.hasta && x.fecha == r.hasta)) && (!x.tarjeta || !r.tarjeta || x.tarjeta == r.tarjeta)));
  const keepE = group.find(x => x.estado == 'procesado') || group.find(x => x.msgId) || group[0];
  const id = keepE.id, mine = new Set(group.map(x => x.id));
  const meta = group.find(x => x.msgId) || {};
  const pool = [...S.all.values()].sort((a, b) => !!a.hidden - !!b.hidden), used = new Set(), rows = [];
  let nuevas = 0, conc = 0, cuo = 0;
  const near = (a, b) => Math.abs(dd(pd(a), pd(b))) <= 2;
  // Titular y adicionales comparten el estado de cuenta: una compra pegada o anotada con la tarjeta del titular
  // puede salir en el estado como adicional (o al revés). Se prefiere la misma tarjeta; si no, cualquiera de esta cuenta.
  const acct = new Set(r.movs.concat(r.cargos).map(m => m.card).concat(r.tarjeta).filter(Boolean).map(String));
  const sameCard = (t, c) => (t.card || '') === c || (!t.card && (t.src == 'manual' || t.src == 'pegado')) || (acct.has(String(t.card)) && acct.has(String(c)));
  const pick = (ok, mv) => { const f = L => L.find(t => ok(t) && t.date == mv.date) || L.find(t => ok(t) && near(t.date, mv.date)); return f(pool.filter(t => (t.card || '') === mv.card)) || f(pool); };
  const all = r.movs.concat(r.cargos.map(c => Object.assign({}, c, { cargo: true })));
  const rate = usdRate();
  all.forEach((mv, n) => {
    // La fila guardada con esta posición solo es la misma si coincide en fecha y comercio (el orden del PDF puede cambiar).
    let sid = 's' + hash(id + '|' + n);
    const prev = S.all.get(sid), same = prev && prev.date == mv.date && norm(prev.merchant) == norm(mv.desc);
    if (prev && !same) sid = 's' + hash(id + '|' + n + '|' + mv.date + '|' + mv.desc);
    const mine0 = same ? prev : S.all.get(sid);
    if (r.moneda == 'USD') {
      // Si el "monto moneda origen" es mucho mayor que el monto en dólares, la compra fue en pesos: se usa ese monto.
      const monto = mv.usd && Math.abs(mv.origen / mv.usd) > 300 ? Math.round(mv.origen) : Math.round(mv.usd * rate);
      const ok = t => !used.has(t.id) && ncuo(t) == 1 && sameCard(t, mv.card) && (!t.stmt || mine.has(t.stmt)) &&
        ((+t.usd && Math.abs(+t.usd - mv.usd) < 0.01) || +t.amount === monto);
      const t = mine0 || pick(ok, mv);
      if (t) { used.add(t.id); if (t.cyc != cycKey || t.stmt != id || +t.usd != mv.usd || (mv.card && t.card != mv.card)) rows.push({ id: t.id, cyc: cycKey, stmt: id, usd: mv.usd, card: mv.card || t.card }); if (t.id != sid) conc++; }
      else { rows.push({ id: sid, date: mv.date, merchant: mv.desc, amount: monto, usd: mv.usd, card: mv.card, src: 'estado', cyc: cycKey, stmt: id, cat: guessCat(mv.desc, monto), fixedId: matchFixed(mv.desc) || '', cuotas: 1, note: mv.cargo ? 'Cargo o abono del estado de cuenta en dólares' : '', created: Date.now() }); nuevas++; }
      return;
    }
    if (mv.cuotas) {
      const upd = { cuotas: mv.cuotas, cuotaVal: mv.valor, amount: mv.total, ini: mk(ci - (mv.cuota - 1)), stmt: id, cyc: '', defer: 0, card: mv.card };
      const ok = t => !used.has(t.id) && (ncuo(t) > 1 || !t.stmt) && sameCard(t, mv.card) && [mv.total, mv.origen].includes(+t.amount);
      // La misma línea ya guardada desde este estado, pero con otro monto (quedó mal leída): se corrige esa fila en vez de crear otra.
      const igual = o => o.date == mv.date && norm(o.merchant || o.desc) == norm(mv.desc);
      const mala = t => !used.has(t.id) && !t.hidden && t.src == 'estado' && mine.has(t.stmt) && ncuo(t) > 1 && sameCard(t, mv.card) && igual(t) && all.filter(igual).length == 1;
      const t = mine0 || pick(ok, mv) || pool.find(mala);
      if (t && t.note == RELEER) Object.assign(upd, { note: '', ignore: '' });
      if (t) { used.add(t.id); rows.push(Object.assign({ id: t.id }, upd)); if (t.id != sid) conc++; }
      else { rows.push(Object.assign({ id: sid, date: mv.date, merchant: mv.desc, card: mv.card, src: 'estado', cat: guessCat(mv.desc), created: Date.now() }, upd)); nuevas++; }
      cuo++;
    } else {
      const ok = t => !used.has(t.id) && ncuo(t) == 1 && sameCard(t, mv.card) && +t.amount === mv.monto && (!t.stmt || mine.has(t.stmt));
      const t = mine0 || pick(ok, mv);
      if (t && t === mine0 && (ncuo(t) > 1 || +t.amount !== mv.monto || t.hidden)) { used.add(t.id); rows.push({ id: t.id, amount: mv.monto, cuotas: 1, cuotaVal: '', ini: '', defer: 0, cyc: cycKey, stmt: id, hidden: '', ignore: '', note: mv.cargo ? 'Cargo o abono del estado de cuenta' : '' }); }
      else if (t) { used.add(t.id); if (t.cyc != cycKey || t.stmt != id || !t.card || (mv.card && t.card != mv.card)) rows.push({ id: t.id, cyc: cycKey, stmt: id, card: mv.card || t.card }); if (t.id != sid) conc++; }
      else { rows.push({ id: sid, date: mv.date, merchant: mv.desc, amount: mv.monto, card: mv.card, src: 'estado', cyc: cycKey, stmt: id, cat: guessCat(mv.desc, mv.monto), fixedId: matchFixed(mv.desc) || '', cuotas: 1, note: mv.cargo ? 'Cargo o abono del estado de cuenta' : '', created: Date.now() }); nuevas++; }
    }
  });
  const est = Object.assign({ id, estado: 'procesado', fecha: r.fecha, desde: r.desde, hasta: r.hasta, proxDesde: r.proxDesde, proxHasta: r.proxHasta, pagarHasta: r.pagarHasta, total: r.total, minimo: r.minimo, cupo: r.cupo, cupoUsado: r.cupoUsado, saldoCuotas: r.saldoCuotas, vencimientos: r.vencimientos || [], tarjeta: r.tarjeta, moneda: r.moneda, banco: r.banco || 'santander', resumen: (nuevas || !keepE.resumen) ? { movs: all.length, nuevas, conciliadas: conc, cuotas: cuo } : keepE.resumen, updated: Date.now() },
    meta.msgId ? { msgId: meta.msgId, filename: meta.filename, subject: meta.subject } : (id == id0 ? extra || {} : {}));
  save([{ table: 'Movimientos', rows }, { table: 'Estados', rows: [est] }, { table: 'Estados', del: [...mine].filter(x => x != id && S.estados.has(x)) }]);
  return est;
}

async function autoRead() {
  if (RO || S.reading || !LS.get('pdfpass', '')) return;
  // Cada estado de cuenta se intenta una sola vez por sesión: si falla, queda marcado y no se repite en bucle.
  // La cartola de la cuenta vista (Cuentamática) la dejaba de lado una versión anterior de la app: se vuelve a leer.
  const pend = [...S.estados.values()].filter(e => (e.estado == 'pendiente' || e.estado == 'omitido' || (e.estado == 'otra' && /cuentam/i.test(e.subject || '')) || (e.estado == 'error' && /atob|decoded|formato desconocido|formato esperado/i.test(e.nota || ''))) && e.msgId && !S.tried.has(e.id)).sort((a, b) => String(a.fecha).localeCompare(String(b.fecha)));
  if (!pend.length) return;
  let ok = 0, bad = 0;
  for (let i = 0; i < pend.length; i++) {
    S.reading = `Leyendo estados de cuenta: ${i + 1} de ${pend.length}…`; renderBanner();
    try { await readStatement(pend[i]); ok++; }
    catch (err) {
      bad++;
      if (err.code == 'password') { toast('La clave de los PDF no es correcta. Revísala en Ajustes.'); break; }
      if (err.code == 'net' || err.code == 'key') { onErr(err); break; }
    }
  }
  S.reading = ''; dedupCuotas(); render();
  if (ok || bad) toast(`${ok} estado${ok == 1 ? '' : 's'} de cuenta leído${ok == 1 ? '' : 's'}` + (bad ? ` · ${bad} con problemas (ver Estados de cuenta)` : ''));
}

/* ---------- formularios ---------- */
function fillCatSelect(sel, val) { sel.innerHTML = catsSorted().map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join(''); if (val) sel.value = val; }
function openTx(t, preset) {
  S.editTx = t || null;
  const inc = t ? t.tipo == 'ingreso' : !!(preset && preset.tipo == 'ingreso');
  S.newInc = !t && inc;
  $('#dtx-t').textContent = t ? (inc ? 'Editar ingreso' : 'Editar movimiento') : inc ? 'Nuevo ingreso' : 'Nuevo gasto';
  $('#tx-itype').innerHTML = ITIPOS.map(([id, n]) => `<option value="${id}">${esc(n)}</option>`).join('');
  $('#tx-itype').value = t && inc ? itype(t) : 'i_otros';
  $('#tx-merchant').closest('label').firstChild.textContent = inc ? 'De quién o por qué' : 'Comercio / descripción';
  $('#tx-remember-t').textContent = inc ? 'Recordar este tipo para quien transfiere' : 'Recordar esta categoría para este comercio';
  fillCatSelect($('#tx-cat'), t ? t.cat : (preset && preset.cat) || '');
  $('#tx-fixed').innerHTML = '<option value="">Ninguno</option>' + [...S.fixed.values()].map(f => `<option value="${esc(f.id)}">${esc(f.name)}</option>`).join('');
  const v = Object.assign({ date: today(), merchant: '', amount: '', cuotas: 1, cuotaVal: '', fixedId: '', note: '', ignore: false }, t || {}, preset || {});
  const defer = t && ncuo(t) > 1 ? Math.max(0, c0(t) - base(t)) : 0;
  const ds2 = $('#tx-defer'); [...ds2.querySelectorAll('[data-x]')].forEach(o => o.remove());
  if (defer > 3) ds2.insertAdjacentHTML('beforeend', `<option data-x value="${defer}">En ${defer} ciclos</option>`);
  $('#tx-date').value = v.date; $('#tx-merchant').value = v.merchant; $('#tx-amount').value = v.amount; $('#tx-cuotas').value = v.cuotas || 1; $('#tx-cval').value = v.cuotaVal || '';
  ds2.value = String(defer); S.defer0 = defer; $('#tx-fixed').value = v.fixedId || ''; $('#tx-note').value = v.note || ''; $('#tx-ignore').checked = !!v.ignore; $('#tx-remember').checked = !!t;
  $('#tx-del').style.display = t ? '' : 'none'; $('#tx-del').dataset.ask = ''; $('#tx-del').textContent = 'Eliminar';
  const src = { ifttt: 'Importado desde la notificación de Santander', estado: 'Importado desde el estado de cuenta', manual: 'Ingresado a mano', pegado: 'Importado desde los movimientos copiados del banco', cuenta: 'Importado desde la cartola de la cuenta' };
  $('#tx-info').textContent = t ? [t.av ? 'Importado desde la notificación de Santander' : src[t.src] || '', t.time, t.card ? cardName(t.card) : '', t.by ? 'por ' + t.by : '', t.stmt ? 'cuadrado con el estado de cuenta' : ''].filter(Boolean).join(' · ') : '';
  const sp = t && detServipag(t);
  $('#tx-serv').innerHTML = sp ? `<div class="lab">Cuentas que pagaste${mesBol(bolDe(t, sp)) ? ' · ' + mesBol(bolDe(t, sp)) : ''}</div>` + sp.L.slice().sort((a, b) => b.monto - a.monto).map(p => `<div class="brow" style="grid-template-columns:minmax(0,1fr) auto;padding:5px 0"><span>${esc(p.nombre)}${p.alias ? ` <span class="sub">${esc(p.alias)}</span>` : ''}</span><b>${fmt(+p.monto)}</b></div>`).join('') : '';
  if (!t && !preset) $('#tx-cat').value = guessCat('');
  // Un ingreso no tiene categoría, cuotas ni gasto fijo: esos campos se esconden y se muestra el tipo de ingreso.
  [$('#tx-cat').closest('label'), $('#tx-cuotas').closest('.f2'), $('#tx-defer').closest('.f2')].forEach(el => { if (el) el.style.display = inc ? 'none' : ''; });
  $('#tx-itype').closest('label').style.display = inc ? '' : 'none';
  if (inc) $('#tx-remember').checked = false;
  if (RO) $('#dtx-t').textContent = inc ? 'Detalle del ingreso' : 'Detalle del movimiento';
  document.querySelectorAll('#ftx input, #ftx select').forEach(i => i.disabled = RO);
  $('#ftx [data-close]').textContent = RO ? 'Cerrar' : 'Cancelar';
  $('#dtx').showModal();
}
$('#tx-merchant').addEventListener('change', () => { if (!S.editTx && S.newInc && $('#tx-merchant').value) $('#tx-itype').value = guessInc($('#tx-merchant').value); if (!S.editTx && !S.newInc && $('#tx-merchant').value) { $('#tx-cat').value = guessCat($('#tx-merchant').value); const f = matchFixed($('#tx-merchant').value); if (f) $('#tx-fixed').value = f; } });
$('#ftx').addEventListener('submit', e => {
  e.preventDefault();
  const t = S.editTx, n = Math.max(1, +$('#tx-cuotas').value | 0 || 1), defer = +$('#tx-defer').value || 0;
  const d = { date: $('#tx-date').value, merchant: $('#tx-merchant').value.trim(), amount: Math.round(+$('#tx-amount').value || 0), cat: $('#tx-cat').value, cuotas: n,
    cuotaVal: Math.round(+$('#tx-cval').value || 0) || '', fixedId: $('#tx-fixed').value || '', note: $('#tx-note').value.trim(), ignore: $('#tx-ignore').checked, updated: Date.now() };
  const tmp = Object.assign({}, t || {}, d);
  d.defer = defer; d.ini = n > 1 ? (t && t.ini && ncuo(t) == n && t.date == d.date && defer == S.defer0 ? t.ini : mk(base(tmp) + defer)) : ''; // sin cambios en fecha, cuotas o inicio, vale el mes que fijó el banco
  const ops = [];
  const inc = t ? t.tipo == 'ingreso' : S.newInc;
  if (inc) { d.tipo = 'ingreso'; d.cat = $('#tx-itype').value; d.cuotas = 1; d.cuotaVal = ''; d.fixedId = ''; d.defer = 0; d.ini = ''; }
  if (t && t.cat != d.cat) d.catManual = true; // la elección a mano manda sobre las reglas automáticas
  if (t) ops.push({ table: 'Movimientos', rows: [Object.assign({ id: t.id }, d)] });
  else ops.push({ table: 'Movimientos', rows: [Object.assign({ id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), src: 'manual', by: LS.get('me', ''), created: Date.now() }, d)] });
  if (inc) {
    // Recordar el tipo para quien transfiere: se aplica también a sus otros ingresos.
    if ($('#tx-remember').checked && d.merchant && !generico(d.merchant)) {
      ops.push({ table: 'Reglas', rows: [{ id: incKey(d.merchant), cat: d.cat, m: d.merchant }] });
      const o = visible().filter(x => x.tipo == 'ingreso' && (!t || x.id != t.id) && ruleKey(x.merchant) == ruleKey(d.merchant) && itype(x) != d.cat);
      if (o.length) { ops.push({ table: 'Movimientos', rows: o.map(x => ({ id: x.id, cat: d.cat })) }); toast(`También se cambiaron ${o.length} ingreso(s) de ${d.merchant}`); }
    }
    save(ops); $('#dtx').close(); return;
  }
  // En comercios de mall no se recuerda el comercio: el mismo nombre se usa para locales distintos.
  if ($('#tx-remember').checked && d.merchant && !isMall(d.merchant) && !generico(d.merchant) && (!t || t.cat != d.cat)) {
    const k = ruleKey(d.merchant);
    ops.push({ table: 'Reglas', rows: [{ id: k, cat: d.cat, m: d.merchant }] });
    if (t) { const o = visible().filter(x => x.id != t.id && ruleKey(x.merchant) == k && x.cat != d.cat); if (o.length) { ops.push({ table: 'Movimientos', rows: o.map(x => ({ id: x.id, cat: d.cat })) }); toast(`También se movieron ${o.length} compra(s) de ese comercio`); } }
  }
  save(ops); $('#dtx').close();
});
$('#tx-del').onclick = () => {
  const t = S.editTx, b = $('#tx-del'); if (!t) return;
  if (b.dataset.ask != '1') { b.dataset.ask = '1'; b.textContent = '¿Seguro? Toca otra vez'; return; }
  if (t.src == 'manual') save({ table: 'Movimientos', del: [t.id] }); else put('Movimientos', { id: t.id, hidden: true, ignore: true });
  $('#dtx').close(); toast(t.src == 'manual' ? 'Eliminado' : 'Ocultado (no volverá a importarse)');
};

function openCat(c) {
  S.editCat = c || null; $('#dcat-t').textContent = c ? 'Editar categoría' : 'Nueva categoría';
  $('#cat-name').value = c ? c.name : ''; $('#cat-limit').value = c ? (+c.limit || 0) : 0; $('#cat-kw').value = c ? (c.kw || '') : '';
  S.catColor = c ? c.color : COLORS[S.cats.size % COLORS.length]; drawSw();
  $('#cat-del').style.display = c && c.id != 'otros' ? '' : 'none'; $('#cat-del').dataset.ask = ''; $('#cat-del').textContent = 'Eliminar';
  $('#dcat').showModal();
}
function drawSw() { $('#cat-sw').innerHTML = COLORS.map(c => `<button type="button" style="background:${c}" aria-label="Color ${c}" aria-pressed="${c == S.catColor}" data-col="${c}"></button>`).join(''); }
$('#cat-sw').addEventListener('click', e => { const b = e.target.closest('[data-col]'); if (b) { S.catColor = b.dataset.col; drawSw(); } });
$('#fcatf').addEventListener('submit', e => {
  e.preventDefault(); const c = S.editCat;
  const d = { name: $('#cat-name').value.trim(), limit: Math.round(+$('#cat-limit').value || 0), kw: $('#cat-kw').value.trim(), color: S.catColor };
  if (c) put('Categorias', Object.assign({ id: c.id }, d));
  else { let id = norm(d.name).toLowerCase().replace(/ /g, '-').slice(0, 40) || 'cat'; if (S.cats.has(id)) id += Date.now().toString(36); put('Categorias', Object.assign({ id, order: S.cats.size }, d)); }
  $('#dcat').close();
});
$('#cat-del').onclick = () => {
  const c = S.editCat, b = $('#cat-del'); if (!c) return;
  if (b.dataset.ask != '1') { b.dataset.ask = '1'; b.textContent = 'Sus compras pasan a Otros. ¿Seguro?'; return; }
  const moved = visible().filter(t => t.cat == c.id).map(t => ({ id: t.id, cat: 'otros' }));
  save([{ table: 'Movimientos', rows: moved }, { table: 'Categorias', del: [c.id] }]); $('#dcat').close();
};

function openFix(f) {
  S.editFix = f || null; $('#dfix-t').textContent = f ? 'Editar pago' : 'Nuevo pago';
  fillCatSelect($('#fix-cat'), f ? f.cat : 'dividendo');
  $('#fix-name').value = f ? f.name : ''; $('#fix-amount').value = f ? f.amount : ''; $('#fix-day').value = f ? f.day : 5; $('#fix-match').value = f ? (f.match || '') : '';
  $('#fix-meses').value = f && f.meses || ''; $('#fix-auto').checked = !!(f && f.auto);
  $('#fix-del').style.display = f ? '' : 'none'; $('#dfix').showModal();
}
$('#ffix').addEventListener('submit', e => {
  e.preventDefault(); const f = S.editFix;
  const d = { name: $('#fix-name').value.trim(), amount: Math.round(+$('#fix-amount').value || 0), day: +$('#fix-day').value || 1, cat: $('#fix-cat').value, match: $('#fix-match').value.trim(), meses: $('#fix-meses').value, auto: $('#fix-auto').checked ? '1' : '' };
  put('Fijos', Object.assign({ id: f ? f.id : 'f' + Date.now().toString(36) }, d)); $('#dfix').close();
});
$('#fixlist').addEventListener('change', e => {
  const b = e.target.closest('[data-pago]'); if (!b) return;
  const k = b.dataset.pago, bo = k.startsWith('bo:') && boletas().L.find(x => 'bo:' + x.id == k), ci = bo ? cycleOf(bo.due) : S.cyc; // la marca de una boleta queda en el ciclo en que vence
  const M = marcas(ci); if (b.checked) M[k] = Date.now(); else delete M[k];
  put('Config', { id: pagoKey(ci), value: JSON.stringify(M) });
});
$('#sugbtn').onclick = () => {
  S.sug = sugeridos();
  $('#suglist').innerHTML = S.sug.map((s, i) => `<label class="ck"><input type="checkbox" value="${i}"${s.si ? ' checked' : ''}><span><b>${esc(s.name)}</b> · ${s.amount ? 'cerca de ' + fmt(s.amount) : 'monto por definir'}<br><span class="sub">${s.meses ? esc(s.meses.split(',').map(m => MESL[m - 1]).join(', ')) : 'Día ' + s.day}${s.auto ? ' · se descuenta solo' : ''}${s.match ? ' · ' + esc(s.match) : ''}</span></span></label>`).join('');
  $('#dsug').showModal();
};
$('#fsug').addEventListener('submit', e => {
  e.preventDefault();
  const rows = [...document.querySelectorAll('#suglist input:checked')].map(i => { const s = Object.assign({}, S.sug[+i.value]); delete s.si; return Object.assign({ id: 'f' + Date.now().toString(36) + i.value }, s); });
  save({ table: 'Fijos', rows }); $('#dsug').close();
  if (rows.length) toast(`${rows.length} pago${rows.length == 1 ? '' : 's'} agregado${rows.length == 1 ? '' : 's'} a la lista`);
});
$('#fix-del').onclick = () => { const f = S.editFix; if (f) save({ table: 'Fijos', del: [f.id] }); $('#dfix').close(); };
/* Mover disponible: de una categoría a otra, solo en el ciclo que se está viendo. */
function moveInfo() {
  const ci = S.cyc, a = $('#mv-a').value, b = $('#mv-b').value, m = Math.round(+$('#mv-m').value || 0), C = calc(ci), { pend, max } = paraMover(a, ci, C);
  let h = `Puedes mover hasta <b>${fmt(max)}</b> desde ${esc(cat(a).name)}` + (pend ? `, ya descontados ${fmt(pend)} de gastos fijos que faltan por pagar` : '') + '.';
  const ok = m > 0 && m <= max && a != b;
  if (a == b) h = 'Elige dos categorías distintas.';
  else if (m > max) h = `<span style="color:var(--bad)">Es más de lo que queda.</span> ` + h;
  else if (ok) h = `${esc(cat(a).name)} queda con un límite de <b>${fmt(limOf(a, ci) - m)}</b> y ${esc(cat(b).name)} con <b>${fmt(limOf(b, ci) + m)}</b>, solo en ${esc(cycName(ci))}.`;
  $('#mv-info').innerHTML = h; $('#mv-go').disabled = !ok;
  return ok ? { a, b, m } : null;
}
$('#movebtn').onclick = () => {
  const ci = S.cyc, C = calc(ci), L = catsSorted().filter(c => conLim(c.id)), A = L.filter(c => paraMover(c.id, ci, C).max > 0);
  if (!A.length) { toast('A ninguna categoría le queda disponible en este ciclo'); return; }
  $('#mv-a').innerHTML = A.map(c => `<option value="${esc(c.id)}">${esc(c.name)} (quedan ${fmt(paraMover(c.id, ci, C).max)})</option>`).join('');
  $('#mv-b').innerHTML = L.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('');
  // Parte por la que más le sobra y la que va más apretada.
  $('#mv-a').value = A.slice().sort((x, y) => paraMover(y.id, ci, C).max - paraMover(x.id, ci, C).max)[0].id;
  const uso = c => (C.byCat[c.id] || 0) / Math.max(1, limOf(c.id, ci));
  $('#mv-b').value = L.filter(c => c.id != $('#mv-a').value).sort((x, y) => uso(y) - uso(x))[0].id;
  $('#mv-m').value = ''; moveInfo(); $('#dmove').showModal();
};
['#mv-a', '#mv-b', '#mv-m'].forEach(s => $(s).addEventListener('input', moveInfo));
$('#fmove').addEventListener('submit', e => {
  e.preventDefault(); const x = moveInfo(); if (!x) return;
  x.id = Date.now().toString(36);
  save({ table: 'Config', rows: [{ id: movKey(S.cyc), value: JSON.stringify(movidos(S.cyc).concat(x)) }] });
  $('#dmove').close(); toast(`${fmt(x.m)} pasaron de ${cat(x.a).name} a ${cat(x.b).name}`);
});
$('#moved').addEventListener('click', e => {
  const b = e.target.closest('[data-unmove]'); if (!b) return;
  const L = movidos(S.cyc), x = L.find(y => y.id == b.dataset.unmove); if (!x) return;
  if (limOf(x.b, S.cyc) - x.m < 0) { toast(`Parte de eso ya salió de ${cat(x.b).name}: deshaz primero ese otro movimiento`); return; }
  save({ table: 'Config', rows: [{ id: movKey(S.cyc), value: JSON.stringify(L.filter(y => y != x)) }] });
  toast('Deshecho');
});
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());

$('#cfgform').addEventListener('input', () => S.cfgDirty = true);
$('#cfgform').addEventListener('submit', e => {
  e.preventDefault();
  const cs = {}; document.querySelectorAll('#cfg-cards input').forEach(i => { if (i.value.trim()) cs[i.dataset.c] = i.value.trim(); });
  save({ table: 'Config', rows: [{ id: 'closeDay', value: $('#cfg-close').value }, { id: 'usd', value: $('#cfg-usd').value || '950' }, { id: 'alertEmails', value: $('#cfg-mails').value.trim() }, { id: 'cards', value: JSON.stringify(cs) }] });
  S.cfgDirty = false; toast('Ajustes guardados');
});
const compRow = p => `<div class="crow" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;align-items:end"><label>Nombre<input class="f" data-k="n" value="${esc(p.n || '')}" placeholder="Crédito de consumo"></label><label>Texto del gasto<input class="f" data-k="g" value="${esc(p.g || '')}" placeholder="N° del crédito"></label><label>O toda una categoría<select class="f" data-k="c"><option value="">—</option>${catsSorted().map(c => `<option value="${esc(c.id)}"${c.id == p.c ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label><label>Quién transfiere<input class="f" data-k="i" value="${esc(p.i || '')}" placeholder="Nombre Apellido"></label><button class="btn sm" type="button" data-delcomp>Quitar</button></div>`;
function renderComp() { if (!S.compDirty && $('#complist')) $('#complist').innerHTML = comps().map(compRow).join('') || '<p class="muted">Ninguno aún.</p>'; }
if ($('#compform')) {
$('#addcomp').onclick = () => { if (!$('#complist .crow')) $('#complist').innerHTML = ''; $('#complist').insertAdjacentHTML('beforeend', compRow({})); S.compDirty = true; };
$('#complist').addEventListener('click', e => { const b = e.target.closest('[data-delcomp]'); if (b) { b.closest('.crow').remove(); S.compDirty = true; } });
$('#compform').addEventListener('input', () => S.compDirty = true);
$('#compform').addEventListener('submit', e => {
  e.preventDefault();
  const L = [...document.querySelectorAll('#complist .crow')].map(r => { const o = {}; r.querySelectorAll('[data-k]').forEach(i => o[i.dataset.k] = i.value.trim()); return o; }).filter(o => (o.g || o.c) && o.i);
  save({ table: 'Config', rows: [{ id: 'compensa', value: JSON.stringify(L) }] });
  S.compDirty = false; toast('Pagos compensados guardados');
});
}
$('#devform').addEventListener('input', () => S.devDirty = true);
$('#devform').addEventListener('submit', e => {
  e.preventDefault();
  LS.set('me', $('#dv-name').value.trim()); LS.set('pdfpass', $('#dv-pdfpass').value.trim());
  S.devDirty = false; toast('Guardado en este teléfono');
  [...S.estados.values()].filter(x => x.estado == 'clave').forEach(x => localApply({ table: 'Estados', rows: [{ id: x.id, estado: 'pendiente' }] }));
  autoRead();
});
const cfgLink = c => location.origin + location.pathname + '#cfg=' + encodeURIComponent(btoa(JSON.stringify(c)));
const readCfg = h => JSON.parse(atob(decodeURIComponent(h)));
$('#copyver').onclick = async () => {
  const b = $('#copyver'); if (b.disabled) return;
  b.disabled = true;
  try {
    if (!S.verk) { toast('Preparando el enlace…'); S.verk = (await call('verkey')).clave; }
    // El navegador puede negarse a copiar si el servidor tardó: con el enlace ya listo, el segundo toque sí copia.
    try { await navigator.clipboard.writeText(cfgLink({ u: API.u, k: S.verk, r: 1 })); toast('Enlace de solo lectura copiado'); }
    catch (e) { toast('Enlace listo: toca el botón otra vez para copiarlo'); }
  } catch (e) { toast(/desconocida/.test(e.message) ? 'Falta publicar la nueva versión de Code.gs en Apps Script' : e.message); }
  finally { b.disabled = false; }
};
$('#copylink').onclick = async () => {
  const link = cfgLink({ u: API.u, k: API.k });
  try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); } catch (e) { toast('No se pudo copiar'); }
};
$('#logout').onclick = () => { if ($('#logout').dataset.ask != '1') { $('#logout').dataset.ask = '1'; $('#logout').textContent = '¿Seguro? Toca otra vez'; return; } ['api', 'cache', 'outbox', 'ro'].forEach(k => LS.del(k)); location.hash = ''; location.reload(); };
// En iPhone la app instalada no comparte datos con Safari: basta pegar aquí el enlace completo que se recibió.
$('#su-url').addEventListener('input', () => {
  const m = /#cfg=([^\s&]+)/.exec($('#su-url').value); if (!m) return;
  try { const c = readCfg(m[1]); if (c.u && c.k) { $('#su-url').value = c.u; $('#su-key').value = c.k; LS.set('ro', !!c.r); toast('Enlace reconocido: toca Conectar'); } } catch (e) { toast('El enlace de configuración no es válido'); }
});
$('#setupform').addEventListener('submit', e => {
  e.preventDefault();
  API = { u: $('#su-url').value.trim(), k: $('#su-key').value.trim() }; LS.set('api', API); setRO(LS.get('ro', false));
  if ($('#su-name').value.trim()) LS.set('me', $('#su-name').value.trim());
  document.body.classList.remove('nosetup'); location.hash = 'resumen'; route(); load();
});

$('#pdfup').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    S.reading = 'Leyendo ' + f.name + '…'; renderBanner();
    const r = await Statement.read(new Uint8Array(await f.arrayBuffer()), LS.get('pdfpass', ''));
    if (!r.ok) throw new Error('El PDF no tiene el formato de estado de cuenta esperado');
    if (r.kind == 'cuenta') { const ex = [...S.estados.values()].find(x => x.tipo == 'cuenta' && x.hasta == r.hasta && x.tarjeta == 'cta' + (r.cuenta || '').slice(-4)); const est = cartolaEstado(ex ? ex.id : 'k' + (r.cuenta || '').slice(-4) + r.hasta.replace(/-/g, ''), r, ex ? {} : { subject: 'Subido a mano: ' + f.name }); toast(`Cartola leída: ${est.resumen.nuevas} movimientos agregados, ${est.resumen.conciliadas} ya estaban`); return; }
    const ex = [...S.estados.values()].find(x => x.hasta == r.hasta && (x.moneda || 'CLP') == r.moneda && (x.banco || 'santander') == (r.banco || 'santander') && (x.tarjeta || r.tarjeta) == r.tarjeta);
    const est = reconcile(ex ? ex.id : 'u' + (r.tarjeta || '') + r.hasta.replace(/-/g, ''), r, ex ? {} : { subject: 'Subido a mano: ' + f.name });
    toast(`Listo: ${est.resumen.nuevas} movimientos agregados, ${est.resumen.cuotas} cuotas actualizadas`);
  } catch (err) { toast(err.code == 'password' ? (LS.get('pdfpass', '') ? 'La clave de los PDF no es correcta' : 'El PDF tiene clave: guárdala en Ajustes') : err.message); }
  finally { S.reading = ''; render(); }
});

/* ---------- importar movimientos pegados desde la web del banco ---------- */
/** Cruza los movimientos pegados con los que ya hay (IFTTT, estados de cuenta, importaciones anteriores).
    Una compra ya existe si coincide el monto, la fecha (±2 días) y la tarjeta (o alguna de las dos no la indica). */
function planImport(movs, card) {
  const pool = [...S.all.values()].filter(t => t.date && t.src != 'cuenta'), used = new Set(), rows = [], seen = {};
  let existentes = 0, recuperados = 0;
  const near = (a, b) => Math.abs(dd(pd(a), pd(b))) <= 2;
  // Una compra eliminada (oculta) que el banco sí muestra se recupera; las copias que la app ocultó por duplicadas, no.
  const shown = pool.filter(t => !t.hidden), back = pool.filter(t => t.hidden && ncuo(t) == 1 && t.note != 'Duplicado oculto'), rest = pool.filter(t => t.hidden && !back.includes(t));
  // Titular y adicionales de Santander salen juntos en la web del banco: cualquier tarjeta Santander cuenta como la misma.
  const stdr = new Set([...S.all.values()].filter(t => t.src == 'ifttt' && t.card).map(t => t.card)
    .concat([...S.estados.values()].filter(e => (e.banco || 'santander') == 'santander' && e.tipo != 'cuenta' && e.tarjeta).map(e => String(e.tarjeta))));
  const sameAcct = c => c === card || (stdr.has(card) && stdr.has(c));
  for (const mv of movs) {
    const amount = mv.monto;
    const ok = t => !used.has(t.id) && +t.amount === amount && (!card || !t.card || sameAcct(t.card));
    const find = L => L.find(t => ok(t) && t.date == mv.date) || L.find(t => ok(t) && near(t.date, mv.date));
    // La web muestra el precio sin intereses y el estado de cuenta guarda el total con ellos: misma fecha y comercio, en cuotas y algo más cara.
    const conInt = t => !used.has(t.id) && ncuo(t) > 1 && t.date == mv.date && (!card || !t.card || sameAcct(t.card)) && norm(t.merchant) == norm(mv.desc) && amount > 0 && +t.amount > amount && +t.amount <= amount * 1.8;
    const t = find(shown) || shown.find(conInt) || find(back) || find(rest);
    if (t && back.includes(t)) { used.add(t.id); recuperados++; rows.push({ id: t.id, hidden: '', ignore: '', card: t.card || card }); continue; }
    if (t) { used.add(t.id); existentes++; if (card && !t.card) rows.push({ id: t.id, card }); continue; }
    const k = [card, mv.date, mv.desc, mv.monto].join('|'); seen[k] = (seen[k] || 0) + 1;
    rows.push({ id: 'p' + hash(k + '|' + seen[k]), src: 'pegado', date: mv.date, merchant: mv.desc, amount, card: card || '',
      cuotas: mv.cuotas > 1 ? mv.cuotas : 1, cuotaVal: mv.cuotas > 1 ? Math.round(amount / mv.cuotas) : '',
      cat: guessCat(mv.desc, amount), fixedId: matchFixed(mv.desc) || '', note: amount < 0 ? 'Abono o devolución' : '', by: LS.get('me', ''), created: Date.now() });
  }
  return { rows, nuevos: rows.filter(r => r.src == 'pegado'), existentes, recuperados };
}
/* Cartola de la cuenta corriente: los pagos de tarjetas y los traspasos entre cuentas propias no se cuentan
   (las compras ya están en cada tarjeta); los abonos son ingresos; el resto suma a las categorías del ciclo. */
const CTA_TARJETA = /TRASPASO.*\bT\.? ?CR[EÉ]DITO|PAGO.*(TARJETA|TARJ\b|CMR|CAT ADM|CENCOSUD|SCOTIA|RIPLEY|PRESTO|VISA|MASTERCARD)|COMPRA DE DIVISAS/i;
const CTA_PROPIA = /^TRASPASO\b.*\b(CUENTAM[AÁ]TICA|CUENTA|CTA|AHORRO|L[IÍ]NEA)/i;
const CTA_CAT = [[/HIPOTEC/i, 'dividendo'], [/SERVIPAG|AGUAS/i, 'basicos'], [/UNIVERSIDAD/i, 'universidad'], [/COLEGIO/i, 'colegio'], [/ISAPRE|CLINICA/i, 'isapre']];
function ctaName(d, inc) {
  d = d.replace(/^[\d.]{6,12}-?[\dK]?\s+/i, '').replace(/\s+/g, ' ').trim();
  const t = /^TEF\s+[\dK.]+-?[\dK]?\s+(.*)$/i.exec(d);
  if (t) return (inc ? 'Transferencia de ' : 'Transferencia a ') + t[1];
  const m = /^TRANSF\.?(?:\s+(A|DE)\b)?\s*(.*)$/i.exec(d);
  return !m ? d : m[2] ? (/^a$/i.test(m[1] || '') ? 'Transferencia a ' : 'Transferencia de ') + m[2] : 'Transferencia';
}
/** ¿El texto nombra al titular? Primer nombre más el segundo nombre o el primer apellido (el banco a veces lo corta: "LUIS ALBERTO UG"). */
function ownName(s, titular) {
  const w = norm(titular).split(' ').filter(x => x.length > 1); if (w.length < 2) return false;
  const N = norm(s).split(' '), ap = w[w.length >= 4 ? 2 : 1];
  return N.includes(w[0]) && (N.includes(ap) || (w.length >= 3 && N.includes(w[1])) || N.some(k => k.length >= 2 && k != w[0] && ap.startsWith(k) && N.indexOf(k) > N.indexOf(w[0])));
}
const XFER = /\b(TEF|TRANSF|TRASPASO)/i;
/** ¿La transferencia nombra a otra persona o empresa? Entonces no es un traspaso propio, aunque coincidan monto y fecha. */
function tercero(merchant, titular) {
  const m = /^Transferencia (?:de|a) (.+)$/i.exec(merchant || ''), yo = norm(titular).split(' ')[0]; if (!m || !yo) return false;
  const N = norm(m[1]);
  return /[A-Z]{3}/.test(N) && !N.split(' ').includes(yo) && !/\b(BANCO|SCOTIA\w*|SANTANDER|INTERNET|OTROS?|CTA|CUENTA|FONDOS|PROPIAS?|TERCEROS)\b/.test(N);
}
/** Nombre provisorio de un aviso de transferencia (el banco no dice a quién): no sirve para recordar categorías. */
const generico = m => /^Transferencia (enviada|recibida)$/i.test(m || '');
function catCta(merchant, desc) {
  const r = S.rules.get(ruleKey(merchant)); if (r && S.cats.has(r.cat)) return r.cat;
  for (const [rx, id] of CTA_CAT) if (rx.test(desc) && S.cats.has(id)) return id;
  return guessCat(merchant);
}
function planCuenta(P) {
  const card = 'cta' + (P.cuenta || '0000').slice(-4), rows = [], seen = {}, used = new Set(), T = { ing: 0, gas: 0, exc: 0, nIng: 0, nGas: 0, nExc: 0 };
  const manual = [...S.all.values()].filter(t => t.src == 'manual' && !t.card && t.date && !t.hidden);
  // Movimientos de tus otras cuentas: un traspaso sale de una y entra a la otra por el mismo monto (±3 días).
  const others = [...S.all.values()].filter(t => t.src == 'cuenta' && t.card != card && !t.hidden), upd = [];
  const cur = [...S.all.values()].filter(t => t.src == 'cuenta' && t.card == card);
  const titular = /^\S+(\s+\S+){2,}$/.test(P.titular || '') ? P.titular : S.cfg.titular || '';
  // Avisos del teléfono: el banco puede fecharlos unos días después, y el débito pudo quedar en la otra cuenta Santander.
  const stdrCta = /santander/i.test(P.banco || ctaBank(card)), avisos = [...S.all.values()].filter(t => t.av && t.src == 'cuenta' && (t.card == card || (stdrCta && /^debito/.test(t.av) && t.av != 'debito ok')));
  const cfg = [], compl = [];
  let existentes = 0;
  // Totales de toda la cartola (también lo que ya estaba), para el resumen del estado.
  const A = { ing: 0, gas: 0, exc: 0 }, cnt = t => { A[t.ignore ? 'exc' : t.tipo == 'ingreso' ? 'ing' : 'gas'] += +t.amount || 0; };
  for (const m of P.movs) {
    const k = [card, m.date, m.desc, m.cargo, m.abono, m.saldo].join('|'); seen[k] = (seen[k] || 0) + 1;
    const id = 'c' + hash(k + '|' + seen[k]);
    if (S.all.has(id)) { used.add(id); cnt(S.all.get(id)); existentes++; continue; }
    const inc = !m.cargo, amount = m.cargo || m.abono, merchant = ctaName(m.desc, inc);
    // El mismo movimiento pudo venir en otro formato (Excel, .dat o la cartola en PDF): misma cuenta, monto y sentido, ±1 día.
    const same = t => !used.has(t.id) && (t.tipo == 'ingreso') == inc && +t.amount === amount;
    const ex = cur.find(t => same(t) && t.date == m.date) || cur.find(t => same(t) && Math.abs(dd(pd(t.date), pd(m.date))) <= 1) ||
      avisos.find(t => { const n = Math.round((pd(m.date) - pd(t.date)) / 864e5); return same(t) && n >= 0 && n <= 4; });
    const porCompletar = ex && ex.av && !/ok$/.test(ex.av);
    if (ex && !porCompletar) { used.add(ex.id); cnt(ex); existentes++; continue; }
    if (ex) used.add(ex.id);
    let ignore = false, note = '';
    if (CTA_PROPIA.test(m.desc) || ownName(merchant, titular)) { ignore = true; note = 'Traspaso entre tus cuentas'; }
    else if (!inc && CTA_TARJETA.test(m.desc)) { ignore = true; note = /DIVISAS/i.test(m.desc) ? 'Compra de dólares (pago de la tarjeta en dólares)' : 'Pago de tarjeta: sus compras ya están contadas'; }
    if (XFER.test(m.desc) && (!ignore || /^Traspaso/.test(note)) && !tercero(merchant, titular)) {
      const p = others.find(t => !used.has(t.id) && (t.tipo == 'ingreso') != inc && +t.amount === amount && Math.abs(dd(pd(t.date), pd(m.date))) <= 3 && XFER.test(t.merchant) && !tercero(t.merchant, titular));
      if (p && (ignore || (p.ignore && /^Traspaso/.test(p.note || '')))) {
        used.add(p.id); ignore = true; note = 'Traspaso entre tus cuentas';
        if (!p.ignore) upd.push({ id: p.id, ignore: true, note });
      }
    }
    if (ex) {
      // Venía de un aviso, que no dice a quién: se completa con los datos del banco, sin tocar lo que se cambió a mano.
      const auto = /^Traspaso/.test(ex.note || ''), otro = tercero(merchant, titular), ig = ignore || (!!ex.ignore && !(auto && otro));
      const u = { id: ex.id, card, av: ex.av.split(' ')[0] + ' ok', ignore: ig, note: ignore ? note : auto && !ig ? '' : ex.note || '', saldo: m.saldo ?? '', ord: m.ord };
      if (generico(ex.merchant)) u.merchant = merchant;
      if (!inc && !ex.catManual && (!ex.cat || ex.cat == 'otros')) u.cat = catCta(u.merchant || ex.merchant, m.desc);
      if (!inc && !ig && !ex.fixedId) u.fixedId = matchFixed(m.desc) || '';
      const deb = /^debito (\d{4})$/.exec(ex.av); if (deb && S.cfg['debito_' + deb[1]] != card) cfg.push({ id: 'debito_' + deb[1], value: card });
      compl.push(u); cnt(Object.assign({}, ex, u)); existentes++; continue;
    }
    if (!ignore) {
      // Si ya se había anotado a mano (mismo monto y sentido, ±3 días; un ingreso esperado, hasta 7 días), no se repite.
      const t = manual.find(t => !used.has(t.id) && (t.tipo == 'ingreso') == inc && +t.amount === amount && Math.abs(dd(pd(t.date), pd(m.date))) <= (inc ? 7 : 3));
      if (t) { used.add(t.id); A[inc ? 'ing' : 'gas'] += amount; existentes++; continue; }
    }
    rows.push({ id, src: 'cuenta', card, date: m.date, merchant, amount, tipo: inc ? 'ingreso' : 'gasto', cat: inc ? '' : catCta(merchant, m.desc), cuotas: 1,
      ignore, note, fixedId: inc || ignore ? '' : matchFixed(m.desc) || '', saldo: m.saldo ?? '', ord: m.ord, by: LS.get('me', ''), created: Date.now() });
    const g = ignore ? 'exc' : inc ? 'ing' : 'gas'; T[g] += amount; A[g] += amount; T['n' + g[0].toUpperCase() + g.slice(1)]++;
  }
  const last = P.movs.filter(m => m.saldo != null).sort((a, b) => b.date.localeCompare(a.date) || a.ord - b.ord)[0];
  let prev = {}; try { prev = JSON.parse(S.cfg['saldo_' + card] || '{}'); } catch (e) {}
  const banco = P.banco || prev.banco || '', tipo = /vista/i.test(P.tipo || '') ? 'Cuenta vista' : prev.tipo || '';
  if (last && (!prev.fecha || prev.fecha < last.date || (prev.fecha == last.date && (prev.saldo != last.saldo || prev.banco != banco || (prev.tipo || '') != tipo)))) cfg.push({ id: 'saldo_' + card, value: JSON.stringify(Object.assign({ saldo: last.saldo, fecha: last.date, banco }, tipo ? { tipo } : {})) });
  else if (tipo && prev.tipo != tipo && prev.fecha) cfg.push({ id: 'saldo_' + card, value: JSON.stringify(Object.assign({}, prev, { tipo })) });
  if (titular && titular != S.cfg.titular) cfg.push({ id: 'titular', value: titular });
  return Object.assign({ rows: rows.concat(upd, compl), nuevos: rows, existentes, completan: compl.length, card, cfg: cfg.length ? cfg : null, banco, cambian: upd.length, all: A }, T);
}
/** Cartola de cuenta en PDF (subida o llegada por correo): agrega sus movimientos como la cartola en Excel y la deja como "leída". */
function cartolaEstado(id, r, extra) {
  const I = planCuenta(r);
  const est = Object.assign({ id, tipo: 'cuenta', estado: 'procesado', nota: '', banco: /scotia/i.test(r.banco || '') ? 'scotiabank' : 'santander', moneda: 'CLP',
    desde: r.desde, hasta: r.hasta, fecha: r.hasta, tarjeta: I.card, total: r.saldoFinal ?? '', saldoInicial: r.saldoInicial ?? '',
    resumen: { movs: r.movs.length, nuevas: I.nuevos.length, conciliadas: I.existentes, ing: I.all.ing, gas: I.all.gas, exc: I.all.exc }, updated: Date.now() }, extra || {});
  save([{ table: 'Movimientos', rows: I.rows }, { table: 'Estados', rows: [est] }].concat(I.cfg ? [{ table: 'Config', rows: I.cfg }] : []));
  return est;
}
async function previewFile() {
  const f = $('#imp-file').files[0]; if (!f) return;
  $('#imp-text').value = ''; $('#imp-go').disabled = true; $('#imp-sum').textContent = 'Leyendo ' + f.name + '…';
  try {
    const P = Statement.parseCuenta(await Statement.readSheet(new Uint8Array(await f.arrayBuffer())));
    if (!P.ok) throw new Error('No reconocí la cartola: el archivo debe tener columnas Fecha, Detalle, Cargo y Abono.');
    S.imp = planCuenta(P);
    cuentaSummary(P, `${esc(P.tipo)}${S.imp.banco ? ' ' + esc(S.imp.banco) : ''} ••${esc(S.imp.card.slice(3))}: `);
  } catch (err) { S.imp = null; $('#imp-sum').textContent = err.message; }
}
function cuentaSummary(P, pre, extra) {
  const d = P.movs.map(m => m.date).sort(), I = S.imp;
  $('#imp-sum').innerHTML = `${pre}leí <b>${P.movs.length}</b> movimientos del ${fds(d[0])} al ${fds(d[d.length - 1])}. ` +
    (I.nuevos.length ? `Se agregarán <b>${I.nuevos.length}</b>: ingresos ${fmt(I.ing)} (${I.nIng}), gastos ${fmt(I.gas)} (${I.nGas})` + (I.nExc ? ` y ${I.nExc} ${I.nExc == 1 ? 'pago de tarjeta o traspaso que no se cuenta' : 'pagos de tarjetas o traspasos que no se cuentan'} (${fmt(I.exc)})` : '') + '. ' : 'No hay movimientos nuevos. ') +
    (I.existentes ? `${I.existentes} ya estaban en la app. ` : '') +
    (I.completan ? `${I.completan} venía${I.completan == 1 ? '' : 'n'} de avisos del teléfono y se completará${I.completan == 1 ? '' : 'n'} con los datos del banco. ` : '') +
    (I.cambian ? `En tu otra cuenta, ${I.cambian} movimiento${I.cambian == 1 ? '' : 's'} se marcará${I.cambian == 1 ? '' : 'n'} como traspaso entre tus cuentas.` : '') + (extra || '');
  $('#imp-go').disabled = !(I.rows.length || I.cfg);
}
/** Movimientos de una cuenta copiados de la web: se tratan como la cartola (traspasos fuera, abonos como ingresos). */
function previewPasteCuenta(card) {
  const P = Statement.parsePasteCuenta($('#imp-text').value);
  if (!P.ok) { S.imp = null; $('#imp-go').disabled = true; $('#imp-sum').textContent = $('#imp-text').value.trim() ? 'No reconocí movimientos de cuenta en el texto. Copia la tabla completa: Fecha, Detalle, Monto cargo, Monto abono y Saldo.' : ''; return; }
  const info = ctaInfo(card);
  Object.assign(P, { cuenta: card.slice(3), banco: info.banco || '', tipo: info.tipo || 'Cuenta corriente', titular: '' });
  S.imp = planCuenta(P);
  cuentaSummary(P, esc(cardName(card)) + ': ', P.skip.length ? ` Se omitieron ${P.skip.length} líneas (encabezados o sin monto).` : '');
}
function previewImport() {
  if ($('#imp-file').value) $('#imp-file').value = '';
  const card = $('#imp-card').value;
  if (isCta(card)) return previewPasteCuenta(card);
  // Si lo pegado tiene columna de saldo, es de una cuenta: hay que elegirla arriba (las tarjetas traen cargo y abono, pero no saldo).
  if (/monto cargo\s*\t\s*monto abono\s*\t\s*saldo/i.test($('#imp-text').value)) { S.imp = null; $('#imp-go').disabled = true; $('#imp-sum').textContent = 'Esto parece la lista de movimientos de una cuenta: elige la cuenta arriba, en "Tarjeta o cuenta".'; return; }
  const { movs, skip } = Statement.parsePaste($('#imp-text').value);
  S.imp = movs.length ? planImport(movs, $('#imp-card').value) : null;
  $('#imp-go').disabled = !(S.imp && S.imp.rows.length);
  if (!movs.length) { $('#imp-sum').textContent = $('#imp-text').value.trim() ? 'No reconocí movimientos en el texto. Revisa que incluya la fecha y el monto.' : ''; return; }
  const ds = movs.map(m => m.date).sort(), tot = S.imp.nuevos.reduce((a, r) => a + r.amount, 0);
  $('#imp-sum').innerHTML = `Leí <b>${movs.length}</b> movimientos del ${fds(ds[0])} al ${fds(ds[ds.length - 1])}. ` +
    `<b>${S.imp.existentes}</b> ya estaban en la app y se agregarán <b>${S.imp.nuevos.length}</b> (${fmt(tot)}).` +
    (S.imp.recuperados ? ` Además se recuperarán <b>${S.imp.recuperados}</b> que estaban eliminadas en la app: ${S.imp.rows.filter(r => r.hidden === '').map(r => esc((S.all.get(r.id) || {}).merchant || '') + ' ' + fmt(+(S.all.get(r.id) || {}).amount || 0)).join(', ')}.` : '') +
    (skip.length ? ` Se omitieron ${skip.length} líneas (pagos, saldos o encabezados).` : '');
}
$('#importbtn').onclick = () => {
  const cs = [...new Set([...S.all.values()].map(t => t.card).concat([...S.estados.values()].map(e => e.tarjeta)).filter(Boolean))].sort();
  $('#imp-card').innerHTML = '<option value="">No sé / varias tarjetas</option>' + cs.map(c => `<option value="${esc(c)}">${esc(cardName(c))}</option>`).join('');
  $('#imp-text').value = ''; $('#imp-file').value = ''; $('#imp-sum').textContent = ''; $('#imp-go').disabled = true; S.imp = null;
  $('#dimp').showModal();
  load(true); // trae los avisos recién llegados, para no repetirlos
};
$('#imp-text').addEventListener('input', previewImport);
$('#imp-card').addEventListener('change', () => $('#imp-file').value ? previewFile() : previewImport());
$('#imp-file').addEventListener('change', previewFile);
$('#fimp').addEventListener('submit', async e => {
  e.preventDefault(); if ($('#imp-go').disabled || !S.imp || !(S.imp.rows.length || S.imp.cfg)) return;
  // Un aviso pudo guardarse mientras se pegaba: se compara otra vez con lo último del servidor antes de agregar.
  $('#imp-go').disabled = true; $('#imp-sum').textContent = 'Comprobando lo último que llegó…';
  await load(true);
  if (!$('#dimp').open) return;
  if ($('#imp-file').value) await previewFile(); else previewImport();
  if (!S.imp || !(S.imp.rows.length || S.imp.cfg)) { $('#dimp').close(); toast('Ya estaba todo en la app'); return; }
  const n = S.imp.nuevos.length;
  save([{ table: 'Movimientos', rows: S.imp.rows }].concat(S.imp.cfg ? [{ table: 'Config', rows: S.imp.cfg }] : []));
  $('#dimp').close(); S.imp = null;
  toast(`${n} movimiento${n == 1 ? '' : 's'} agregado${n == 1 ? '' : 's'}`);
});

$('#copycsv').onclick = async () => {
  const ci = S.cyc, L = live().filter(t => charge(t, ci)).sort((a, b) => a.date.localeCompare(b.date));
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const csv = ['Fecha;Comercio;Cargo del ciclo;Monto total;Categoría;Cuotas;Tarjeta;Nota', ...L.map(t => [t.date, t.merchant, Math.round(charge(t, ci)), t.amount, t.tipo == 'ingreso' ? ITMAP.get(itype(t)).name : cat(t.cat).name, ncuo(t), cardName(t.card), t.note].map(q).join(';'))].join('\n');
  try { await navigator.clipboard.writeText(csv); toast('CSV copiado: pégalo en Excel o Sheets'); } catch (e) { toast('No se pudo copiar'); }
};

/* ---------- eventos y navegación ---------- */
$('#syncbtn').onclick = async () => {
  const b = $('#syncbtn'); if (b.classList.contains('busy')) return;
  b.classList.add('busy');
  if (RO) { await load(); if (!S.err) toast('Datos actualizados'); b.classList.remove('busy'); return; }
  try { const j = await call('sync'); const r = j.result || {}; await load(true); toast(r.faltan ? `Leí ${r.boletas} boletas y pagos. Quedan ${r.faltan} correos por leer: toca Sincronizar otra vez` : r.boletas && !r.compras && !r.estados ? `${r.boletas} boleta(s) o pago(s) nuevos` : r.compras || r.estados ? `${r.compras || 0} compra(s) y ${r.estados || 0} estado(s) de cuenta nuevos` : 'Todo al día'); }
  catch (e) { onErr(e); }
  finally { b.classList.remove('busy'); }
};
$('#cprev').onclick = () => { S.cyc--; S.cycSel = true; render(); };
$('#cnext').onclick = () => { S.cyc++; S.cycSel = true; render(); };
$('#q').addEventListener('input', e => { S.q = e.target.value; render(); });
$('#fcat').addEventListener('change', e => { S.fcat = e.target.value; render(); });
$('#addtx').onclick = $('#fab').onclick = () => openTx(null);
$('#addcuo').onclick = () => openTx(null, { cuotas: 3, cat: 'compras' });
$('#addinc').onclick = () => openTx(null, { tipo: 'ingreso' });
$('#addcat').onclick = () => openCat(null);
$('#addfix').onclick = () => openFix(null);
document.addEventListener('click', async e => {
  const el = e.target.closest('[data-tx],[data-cat],[data-ecat],[data-fix],[data-read],[data-diag],[data-goimp]'); if (!el) return;
  const d = el.dataset;
  if (d.goimp) { $('#importbtn').click(); return; }
  if (d.diag) {
    // Copia el texto que se extrajo del PDF, para revisar por qué no se pudo leer.
    el.disabled = true; el.textContent = 'Abriendo…';
    try {
      const j = await call('pdf', { id: d.diag });
      const r = await Statement.read(b64bytes(j.data), LS.get('pdfpass', ''));
      await navigator.clipboard.writeText(r._lines.join('\n'));
      toast(`Texto copiado (${r._lines.length} líneas). Pégalo en la conversación con Claude.`);
    } catch (err) { toast(err.message || 'No se pudo copiar'); }
    el.disabled = false; el.textContent = 'Copiar texto del PDF';
    return;
  }
  if (d.tx) openTx(S.all.get(d.tx));
  else if (d.cat) { S.fcat = d.cat; refreshFilters(); location.hash = 'movimientos'; }
  else if (d.ecat) openCat(S.cats.get(d.ecat));
  else if (d.fix) openFix(S.fixed.get(d.fix));
  else if (d.read) {
    if (!LS.get('pdfpass', '')) { toast('Primero guarda la clave de los PDF en Ajustes'); return; }
    el.disabled = true; el.textContent = 'Leyendo…';
    try { const r = await readStatement(S.estados.get(d.read)); toast('Estado de cuenta leído: ' + r.movs.length + ' movimientos'); }
    catch (err) { toast(err.code == 'password' ? 'La clave de los PDF no es correcta' : err.message); }
    render();
  }
});
for (const ev of ['click', 'pointerover', 'focusin']) $('#v-consumos').addEventListener(ev, e => {
  const b = e.target.closest('.col'); if (!b) return;
  const x = b.closest('.colbox'); x.querySelector('.rd').textContent = b.dataset.rd; x.querySelectorAll('.col').forEach(c => c.classList.toggle('on', c == b));
});
function refreshFilters() { const v = S.fcat; $('#fcat').innerHTML = '<option value="">Todas las categorías</option>' + catsSorted().map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join(''); $('#fcat').value = v; }

const VIEWS = ['resumen', 'movimientos', 'cuenta', 'cuotas', 'estados', 'fijos', 'consumos', 'ajustes'];
function show(v) {
  document.body.classList.toggle('nosetup', v == 'setup');
  ['setup', ...VIEWS].forEach(x => $('#v-' + x).classList.toggle('on', x == v));
  document.querySelectorAll('#tabs a').forEach(a => a.toggleAttribute('aria-current', a.getAttribute('href') == '#' + v));
}
function route() {
  const h = location.hash.slice(1);
  if (h.startsWith('cfg=')) {
    try { const c = readCfg(h.slice(4)); if (c.r && API && !RO && c.u == API.u) toast('Este teléfono ya tiene acceso completo: no se cambió'); else if (c.u && c.k) { setRO(c.r); API = { u: c.u, k: c.k }; LS.set('api', API); toast('App conectada'); } } catch (e) { toast('El enlace de configuración no es válido'); }
    history.replaceState(null, '', location.pathname + '#resumen');
    load();
  }
  if (!API) { show('setup'); return; }
  S.view = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'resumen';
  show(S.view); refreshFilters(); render();
}
addEventListener('hashchange', route);
addEventListener('online', () => flush());
document.addEventListener('visibilitychange', () => { if (document.visibilityState == 'visible' && API) load(true); });
setInterval(() => { if (document.visibilityState == 'visible' && API) load(true); }, 120000);

/* ---------- inicio ---------- */
const cached = LS.get('cache', null);
if (cached) applyData(cached); else buildCycles();
route();
if (API) load(!!cached);
if ('serviceWorker' in navigator && location.protocol == 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
