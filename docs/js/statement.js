/* Lector de estados de cuenta de tarjeta de crédito Santander (moneda nacional).
   Usa pdf.js (global pdfjsLib). Todo ocurre en el dispositivo: el PDF y su clave
   nunca salen del teléfono. */
const Statement = (() => {
  const num = s => +String(s).replace(/[$\s.]/g, '').replace(',', '.');
  const d4 = s => { const [d, m, y] = s.split('/'); return `${y.length == 2 ? '20' + y : y}-${m}-${d}`; };
  const DATE4 = '(\\d{2}\\/\\d{2}\\/\\d{4})';
  const AMT = '\\$\\s?(-?[\\d.]+)';
  const MESES = ['ENERO','FEBRERO','MARZO','ABRIL','MAYO','JUNIO','JULIO','AGOSTO','SEPTIEMBRE','OCTUBRE','NOVIEMBRE','DICIEMBRE'];

  // Agrupa los textos del PDF en líneas según su posición vertical.
  async function lines(pdf) {
    const out = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      const tc = await page.getTextContent();
      const items = tc.items.filter(i => i.str && i.str.trim())
        .map(i => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5], w: i.width || 0 }))
        .sort((a, b) => b.y - a.y || a.x - b.x);
      const rows = [];
      for (const it of items) {
        const r = rows.find(r => Math.abs(r.y - it.y) < 3);
        if (r) r.items.push(it); else rows.push({ y: it.y, items: [it] });
      }
      rows.sort((a, b) => b.y - a.y);
      for (const r of rows) {
        r.items.sort((a, b) => a.x - b.x);
        out.push({ page: p, y: r.y, text: r.items.map(i => i.s).join(' ').replace(/\s+/g, ' ').trim(), items: r.items });
      }
    }
    return out;
  }

  async function open(data, password) {
    const task = pdfjsLib.getDocument({ data, password: password || undefined });
    try { return await task.promise; }
    catch (e) {
      if (e && e.name == 'PasswordException') { const err = new Error(password ? 'Clave incorrecta' : 'El PDF tiene clave'); err.code = 'password'; throw err; }
      throw e;
    }
  }

  function parse(L) {
    const T = L.map(l => l.text);
    const find = re => { for (const t of T) { const m = re.exec(t); if (m) return m; } return null; };
    const r = { moneda: T.some(t => /MONEDA NACIONAL/i.test(t)) ? 'CLP' : (T.some(t => /MONEDA INTERNACIONAL|D[OÓ]LAR/i.test(t)) ? 'USD' : 'CLP') };
    let m;
    if ((m = find(/FECHA ESTADO DE CUENTA\s+(\d{2}\/\d{2}\/\d{4})/))) r.fecha = d4(m[1]);
    if ((m = find(new RegExp('PER[IÍ]ODO FACTURADO\\s+' + DATE4 + '\\s+' + DATE4)))) { r.desde = d4(m[1]); r.hasta = d4(m[2]); }
    if (!r.hasta && (m = find(new RegExp('PER[IÍ]ODO DE FACTURACI[OÓ]N ANTERIOR\\s+' + DATE4 + '\\s+' + DATE4)))) { r.desde = d4(m[2]); r.hasta = r.fecha; }
    if ((m = find(new RegExp('PR[OÓ]XIMO PER[IÍ]ODO DE FACTURACI[OÓ]N\\s+' + DATE4 + '\\s+' + DATE4)))) { r.proxDesde = d4(m[1]); r.proxHasta = d4(m[2]); }
    if ((m = find(new RegExp('PAGAR HASTA\\s+' + DATE4)))) r.pagarHasta = d4(m[1]);
    if ((m = find(new RegExp('MONTO TOTAL FACTURADO A PAGAR\\s+' + AMT)))) r.total = num(m[1]);
    if ((m = find(new RegExp('MONTO M[IÍ]NIMO A PAGAR\\s+' + AMT)))) r.minimo = num(m[1]);
    if ((m = find(new RegExp('^CUPO TOTAL\\s+' + AMT + '\\s+' + AMT + '\\s+' + AMT)))) { r.cupo = num(m[1]); r.cupoUsado = num(m[2]); r.cupoDisp = num(m[3]); }
    if ((m = find(/(?:N[ºo°]|TARJETA DE CR[EÉ]DITO)\s+X{4}\s?X{4}\s?X{4}\s?(\d{4})/))) r.tarjeta = m[1];

    // Vencimiento de cuotas de los próximos meses
    const mi = T.findIndex(t => MESES.filter(x => new RegExp('\\b' + x + '\\b').test(t)).length >= 3);
    if (mi >= 0) {
      const months = T[mi].split(/\s+/).filter(w => MESES.includes(w));
      for (let j = mi + 1; j < Math.min(T.length, mi + 4); j++) {
        const vals = [...T[j].matchAll(/\$\s?(-?[\d.]+)/g)].map(x => num(x[1]));
        if (vals.length >= months.length) {
          r.saldoCuotas = vals.length > months.length ? vals[0] : null;
          r.vencimientos = months.map((mes, k) => ({ mes, monto: vals[vals.length - months.length + k] }));
          break;
        }
      }
    }

    // Detalle de movimientos
    const reCuota = /(\d{2}\/\d{2}\/\d{2})\s+(.+?)\s+(CUOTA FIJA|CUOTA COMERCIO|N\/CUOTAS PRECIO|(?:DOS|TRES|CUATRO|SEIS|DOCE) CUOTAS PREC\w*|[A-Z\/]*CUOTAS?\s[A-Z\/]+)\s+(\d+,\d+)\s*%\s+\$\s?(-?[\d.]+)\s+\$\s?(-?[\d.]+)\s+(\d{2})\/(\d{2})\s+\$\s?(-?[\d.]+)\s*$/;
    const reSimple = /^(?:(.*?)\s+)?(\d{2}\/\d{2}\/\d{2})\s+(.+?)\s+\$\s?(-?[\d.]+)\s*$/;
    let card = r.tarjeta || '', sec = '', on = false;
    r.movs = []; r.cargos = [];
    for (const t of T) {
      if (/2\.\s*PER[IÍ]ODO ACTUAL/.test(t)) { on = true; continue; }
      if (/III\.\s*INFORMACI[OÓ]N DE PAGO/.test(t)) on = false;
      if (!on) continue;
      if ((m = /MOVIMIENTOS TARJETA X+-?(\d{4})/.exec(t))) { card = m[1]; sec = 'ops'; continue; }
      if (/^1\.\s*TOTAL OPERACIONES/.test(t)) { sec = 'ops'; continue; }
      if (/^2\.\s*PRODUCTOS O SERVICIOS/.test(t)) { sec = 'prod'; continue; }
      if (/^3\.\s*CARGOS, COMISIONES/.test(t)) { sec = 'cargos'; continue; }
      if (/^4\.\s*INFORMACI[OÓ]N COMPRAS EN CUOTAS/.test(t)) { sec = 'info'; continue; }
      if (sec == 'info') continue;
      if ((m = reCuota.exec(t))) {
        r.movs.push({ card, date: d4(m[1]), desc: m[2].trim(), tipo: m[3].trim(), tasa: num(m[4]), origen: num(m[5]), total: num(m[6]), cuota: +m[7], cuotas: +m[8], valor: num(m[9]), sec });
        continue;
      }
      if ((m = reSimple.exec(t))) {
        let desc = m[3].trim(), pat = false;
        if (/\s+COMPRAS P\.A\.T\.$/.test(desc)) { desc = desc.replace(/\s+COMPRAS P\.A\.T\.$/, ''); pat = true; }
        if (/^MONTO CANCELADO|^PAGO\b/.test(desc)) continue;
        if (/\d+,\d+\s*%/.test(desc)) { (r.dudosas = r.dudosas || []).push(t); continue; }
        const it = { card, date: d4(m[2]), lugar: (m[1] || '').trim(), desc, monto: num(m[4]), pat, sec };
        (sec == 'cargos' || sec == 'prod' ? r.cargos : r.movs).push(it);
      }
    }
    r.totalOperaciones = r.movs.reduce((a, x) => a + (x.cuotas ? x.valor : x.monto), 0);
    r.ok = !!(r.hasta && r.movs.length);
    return r;
  }

  async function read(data, password) {
    const pdf = await open(data, password);
    const L = await lines(pdf);
    const r = parse(L);
    r._lines = L.map(l => l.text);
    return r;
  }

  return { read, parse, lines };
})();
