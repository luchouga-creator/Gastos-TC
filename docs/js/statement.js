/* Lector de estados de cuenta de tarjeta de crédito: Santander (pesos y dólares), Cencosud Scotiabank,
   Visa Scotiabank y CMR Falabella (pesos).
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

  // Cada banco puede usar una clave distinta: se aceptan varias separadas por coma o espacio y se prueban en orden.
  async function open(data, password) {
    const claves = String(password || '').split(/[\s,;]+/).filter(Boolean);
    for (const pw of claves.length ? claves : [undefined]) {
      try { return await pdfjsLib.getDocument({ data: data.slice(0), password: pw }).promise; }
      catch (e) { if (!e || e.name != 'PasswordException') throw e; }
    }
    const err = new Error(claves.length ? 'Clave incorrecta' : 'El PDF tiene clave'); err.code = 'password'; throw err;
  }

  // Estado de cuenta internacional (en dólares): montos con decimales "1.234,56".
  const numU = s => +String(s).replace(/US\$|\s/g, '').replace(/\./g, '').replace(',', '.');
  const USD = '(?:US\\$)?\\s*(-?[\\d.]*\\d,\\d{2})';
  function parseUSD(L) {
    const T = L.map(l => l.text);
    const find = re => { for (const t of T) { const m = re.exec(t); if (m) return m; } return null; };
    const r = { moneda: 'USD', movs: [], cargos: [] };
    let m;
    if ((m = find(/FECHA ESTADO DE CUENTA\s+(\d{2}\/\d{2}\/\d{4})/))) r.fecha = d4(m[1]);
    if ((m = find(new RegExp('PER[IÍ]ODO FACTURADO DESDE\\s+' + DATE4)))) r.desde = d4(m[1]);
    if ((m = find(new RegExp('PER[IÍ]ODO FACTURADO HASTA\\s+' + DATE4)))) r.hasta = d4(m[1]);
    if (!r.hasta) r.hasta = r.fecha;
    if ((m = find(new RegExp('PAGAR HASTA\\s+' + DATE4)))) r.pagarHasta = d4(m[1]);
    if ((m = find(new RegExp('DEUDA TOTAL\\s+' + USD)))) r.total = numU(m[1]);
    if ((m = find(new RegExp('CUPO TOTAL\\s+' + USD + '\\s+' + USD + '\\s+' + USD)))) { r.cupo = numU(m[1]); r.cupoUsado = numU(m[2]); r.cupoDisp = numU(m[3]); }
    if ((m = find(/TARJETA DE CR[EÉ]DITO\s+X{4}\s?X{4}\s?X{4}\s?(\d{4})/))) r.tarjeta = m[1];
    // Columnas de la tabla, para separar comercio, ciudad y país
    let colCiudad = null, colPais = null;
    const head = L.find(l => /\bCIUDAD\b/.test(l.text) && /PA[IÍ]S/.test(l.text));
    if (head && head.items) for (const it of head.items) { if (/^CIUDAD/.test(it.s)) colCiudad = it.x; if (/^PA[IÍ]S/.test(it.s)) colPais = it.x; }
    const row = new RegExp('^' + DATE4 + '\\s+(.+?)\\s+' + USD + '\\s+' + USD + '\\s*$');
    let card = r.tarjeta || '', sec = '', on = false;
    for (const l of L) {
      const t = l.text;
      if (/INFORMACI[OÓ]N DE TRANSACCIONES/.test(t)) { on = true; continue; }
      if (/COMPROBANTE DE PAGO|^EMISOR\b/.test(t)) on = false;
      if (!on) continue;
      if ((m = /MOVIMIENTOS TARJETA X+-?(\d{4})/.exec(t))) { card = m[1]; sec = 'ops'; continue; }
      if (/^1\.\s*TOTAL OPERACIONES/.test(t)) { sec = 'ops'; continue; }
      if (/^\d\.\s*(PRODUCTOS|CARGOS)/.test(t)) { sec = 'cargos'; continue; }
      if (!(m = row.exec(t))) continue;
      let desc = m[2].trim(), lugar = '', pais = '';
      if (colCiudad != null && l.items) {
        const its = l.items.filter(i => !/^\d{2}\/\d{2}\/\d{4}$/.test(i.s) && !/^-?[\d.]*\d,\d{2}$/.test(i.s));
        desc = its.filter(i => i.x < colCiudad - 2).map(i => i.s).join(' ').trim() || desc;
        lugar = its.filter(i => i.x >= colCiudad - 2 && (colPais == null || i.x < colPais - 2)).map(i => i.s).join(' ').trim();
        pais = colPais != null ? its.filter(i => i.x >= colPais - 2).map(i => i.s).join(' ').trim() : '';
      } else if ((m.pm = /\s([A-Z]{2})$/.exec(desc))) { pais = m.pm[1]; desc = desc.slice(0, -3).trim(); }
      if (/^MONTO CANCELADO|^PAGO\b|^ABONO\b/.test(desc)) continue;
      const it = { card, date: d4(m[1]), desc, lugar, pais, origen: numU(m[3]), usd: numU(m[4]), sec };
      (sec == 'cargos' ? r.cargos : r.movs).push(it);
    }
    r.totalOperaciones = Math.round(r.movs.reduce((a, x) => a + x.usd, 0) * 100) / 100;
    r.ok = !!(r.hasta && (r.movs.length || r.cargos.length || r.total === 0));
    return r;
  }

  /* ---- Otros bancos (solo en pesos). Todos entregan movimientos con el mismo formato que Santander:
     simples {card, date, desc, lugar, monto, sec} y en cuotas {card, date, desc, origen, total, cuota, cuotas, valor, sec}. ---- */
  const D = '(\\d{2}\\/\\d{2}\\/\\d{4})', N = '(-?[\\d.]+)';
  const header = (T, rx) => {
    const find = re => { for (const t of T) { const m = re.exec(t); if (m) return m; } return null; };
    const r = { moneda: 'CLP', movs: [], cargos: [] };
    let m;
    for (const [k, re] of Object.entries(rx)) {
      if (!re || !(m = find(re))) continue;
      if (k == 'periodo') { r.desde = d4(m[1]); r.hasta = d4(m[2]); }
      else if (k == 'prox') { r.proxDesde = d4(m[1]); r.proxHasta = d4(m[2]); }
      else if (k == 'cupo') { r.cupo = num(m[1]); r.cupoUsado = num(m[2]); r.cupoDisp = num(m[3]); }
      else if (k == 'tarjeta') r.tarjeta = m[1];
      else if (k == 'fecha' || k == 'pagarHasta') r[k] = d4(m[1]);
      else r[k] = num(m[1]);
    }
    return r;
  };
  const push = (r, sec, it) => (sec == 'cargos' ? r.cargos : r.movs).push(Object.assign(it, { sec }));
  const fin = r => {
    if (!r.fecha) r.fecha = r.hasta;
    r.totalOperaciones = r.movs.reduce((a, x) => a + (x.cuotas ? x.valor : x.monto), 0);
    r.ok = !!(r.hasta && (r.movs.length || r.cargos.length));
    return r;
  };
  // Fila con "n/N": cuota del mes si N > 1, compra simple si es 1/1
  const fila = (card, date, desc, lugar, origen, total, k, n, cargo) => (+n > 1
    ? { card, date, desc, lugar, origen: num(origen), total: num(total), cuota: +k, cuotas: +n, valor: num(cargo) }
    : { card, date, desc, lugar, monto: num(cargo) });

  function parseCencosud(T) {
    const r = header(T, {
      fecha: /^FECHA\s+(\d{2}\/\d{2}\/\d{4})/, tarjeta: /^TARJETA\s+\*+(\d{4})/,
      periodo: new RegExp('PERIODO FACTURADO\\s+' + D + '\\s+' + D), pagarHasta: new RegExp('PAGAR HASTA\\s+' + D),
      total: /MONTO TOTAL FACTURADO A PAGAR\s+([\d.]+)/, minimo: /MONTO M[IÍ]NIMO A PAGAR\s+([\d.]+)/,
      cupo: /^CUPO TOTAL\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/, prox: new RegExp('PR[OÓ]XIMO PERIODO A FACTURAR\\s+' + D + '\\s+' + D)
    });
    r.banco = 'cencosud';
    const row = new RegExp('^(?:(.*?)\\s+)?' + D + '\\s+(.+?)\\s+' + N + '\\s+' + N + '\\s+(\\d+)\\/(\\d+)\\s+' + N + '$');
    let card = r.tarjeta || '', sec = '', m;
    for (const t of T) {
      if (/^\d\.\s*TOTAL OPERACIONES/.test(t)) { sec = 'ops'; continue; }
      if (/^\d\.\s*(PRODUCTOS|CARGOS)/.test(t)) { sec = 'cargos'; continue; }
      if (/^\d\.\s*INFORMACI[OÓ]N COMPRAS/.test(t) || /III\.\s*INFORMACI[OÓ]N DE PAGO/.test(t)) { sec = ''; continue; }
      if ((m = /^\*{6,}(\d{4})\s+-/.exec(t))) { card = m[1]; continue; }
      if (!sec || !(m = row.exec(t))) continue;
      const desc = m[3].trim();
      if (/^MONTO CANCELADO|^PAGO\b/.test(desc)) continue;
      push(r, sec, fila(card, d4(m[2]), desc, (m[1] || '').trim(), m[4], m[5], m[6], m[7], m[8]));
    }
    return fin(r);
  }

  function parseCMR(T) {
    const r = header(T, {
      fecha: /Fecha Facturaci[oó]n Estado de Cuenta:\s*(\d{2}\/\d{2}\/\d{4})/i,
      periodo: new RegExp('Per[ií]odo Facturado\\s+' + D + '\\s+' + D, 'i'), pagarHasta: new RegExp('Pagar hasta\\s+' + D, 'i'),
      total: /Monto total facturado a pagar\s+([\d.]+)/i, minimo: /Monto m[ií]nimo a pagar\s+([\d.]+)/i,
      cupo: /^Cupo Compras\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i, prox: new RegExp('Pr[oó]ximo Per[ií]odo a Facturar\\s+' + D + '\\s+' + D, 'i'),
      tarjeta: /Titular\s*:\s*\d+\*+(\d{4})/i
    });
    r.banco = 'cmr';
    if (!r.tarjeta) { const c = T.map(t => /N° de Contrato:\s*\d+\*+(\d{4})/i.exec(t)).find(Boolean); if (c) r.tarjeta = c[1]; }
    // Lugar, fecha, descripción, T/A (titular o adicional), monto, total, n/N, [mes de la primera cuota], cargo del mes
    const row = new RegExp('^(?:(.*?)\\s+)?' + D + '\\s+(.+?)\\s+' + N + '\\s+' + N + '\\s+(\\d{2})\\/(\\d{2})(?:\\s+[a-z]{3}-\\d{4})?\\s+' + N + '$', 'i');
    let sec = '', m;
    for (const t of T) {
      if (/^2\.1\s*Total Operaciones/i.test(t)) { sec = 'ops'; continue; }
      if (/^2\.[23]\s/.test(t)) { sec = 'cargos'; continue; }
      if (/III\.\s*INFORMACI[OÓ]N DE PAGO/i.test(t)) { sec = ''; continue; }
      if (!sec || !(m = row.exec(t))) continue;
      const desc = m[3].replace(/\s+[TA]$/, '').trim();
      if (/^Pago\b|^Monto cancelado/i.test(desc)) continue;
      push(r, sec, fila(r.tarjeta || '', d4(m[2]), desc, (m[1] || '').replace(/^S\/I$/, '').trim(), m[4], m[5], m[6], m[7], m[8]));
    }
    return fin(r);
  }

  function parseScotia(T) {
    // Dos formatos: el que llega por correo (en mayúsculas) y el que se descarga de la web del banco
    // (minúsculas, tarjeta con guiones, período con una sola fecha y la referencia en la línea siguiente).
    const r = header(T, {
      fecha: /FECHA ESTADO DE CUENTA\s+(\d{2}\/\d{2}\/\d{4})/i, tarjeta: /TARJETA DE CR[EÉ]DITO\s+(?:VISA\s+)?X{4}-?X{4}-?X{4}-?(\d{4})/i,
      periodo: new RegExp('PER[IÍ]ODO FACTURADO\\s+' + D + '\\s+' + D, 'i'), pagarHasta: new RegExp('PAGAR HASTA\\s+' + D, 'i'),
      total: /MONTO TOTAL FACTURADO A PAGAR(?:\s*\([A-D+]+\))?\s+\$\s?([\d.]+)/i, minimo: /MONTO M[IÍ]NIMO A PAGAR\s+\$\s?([\d.]+)/i,
      cupo: /^CUPO TOTAL\s+\$\s?([\d.]+)\s+\$\s?([\d.]+)\s+\$\s?([\d.]+)/i,
      prox: new RegExp('PR[OÓ]XIMO PER[IÍ]ODO DE FACTURACI[OÓ]N\\s+' + D + '\\s+' + D, 'i')
    });
    r.banco = 'scotiabank';
    if (!r.hasta) {
      const h = T.map(t => new RegExp('PER[IÍ]ODO FACTURADO\\s+' + D + '\\s*$', 'i').exec(t)).find(Boolean);
      const a = T.map(t => new RegExp('PER[IÍ]ODO DE FACTURACI[OÓ]N ANTERIOR\\s+' + D + '\\s+' + D, 'i').exec(t)).find(Boolean);
      if (h) r.hasta = d4(h[1]);
      if (a) { const d = new Date(d4(a[2]) + 'T12:00:00'); d.setDate(d.getDate() + 1); r.desde = d.toISOString().slice(0, 10); }
    }
    // Lugar, fecha, código, [referencia], descripción, monto, total, n/N, cargo del mes
    const row = new RegExp('^(?:(.*?)\\s+)?' + D + '\\s+\\d{4}(?:\\s+\\d{6,})?\\s+(.+?)\\s+\\$\\s?' + N + '\\s+\\$\\s?' + N + '\\s+(\\d{2})\\/(\\d{2})\\s+\\$\\s?' + N + '$');
    let sec = '', m;
    for (const t of T) {
      if (/^\d\.\s*TOTAL OPERACIONES/i.test(t)) { sec = 'ops'; continue; }
      if (/^\d\.\s*(PRODUCTO|CARGOS)/i.test(t)) { sec = 'cargos'; continue; }
      if (/^\d\.\s*INFORMACI[OÓ]N COMPRAS/i.test(t) || /III\.\s*INFORMACI[OÓ]N DE PAGO/i.test(t)) { sec = ''; continue; }
      if (!sec || !(m = row.exec(t))) continue;
      const desc = m[3].replace(/\s+TASA INT\..*$/, '').trim();
      if (/^PAGO(\s+EN EFECTIVO)?$|^MONTO CANCELADO/i.test(desc)) continue;
      push(r, sec, fila(r.tarjeta || '', d4(m[2]), desc, (m[1] || '').trim(), m[4], m[5], m[6], m[7], m[8]));
    }
    return fin(r);
  }

  function parse(L) {
    const T = L.map(l => l.text);
    if (T.some(t => /TARJETA CENCOSUD SCOTIABANK/i.test(t))) return parseCencosud(T);
    if (T.some(t => /^CLIENTE CMR\b/.test(t))) return parseCMR(T);
    if (T.some(t => /^ESTADO DE CUENTA NACIONAL DE TARJETA DE CR[EÉ]DITO/i.test(t))) return parseScotia(T);
    if (T.some(t => /ESTADO DE CUENTA INTERNACIONAL/i.test(t))) return Object.assign(parseUSD(L), { banco: 'santander' });
    const find = re => { for (const t of T) { const m = re.exec(t); if (m) return m; } return null; };
    const r = { banco: 'santander', moneda: T.some(t => /MONEDA NACIONAL/i.test(t)) ? 'CLP' : (T.some(t => /MONEDA INTERNACIONAL|D[OÓ]LAR/i.test(t)) ? 'USD' : 'CLP') };
    let m;
    if ((m = find(/FECHA ESTADO DE CUENTA\s+(\d{2}\/\d{2}\/\d{4})/))) r.fecha = d4(m[1]);
    if ((m = find(new RegExp('PER[IÍ]ODO FACTURADO\\s+' + DATE4 + '\\s+' + DATE4)))) { r.desde = d4(m[1]); r.hasta = d4(m[2]); }
    if (!r.hasta) {
      // En el PDF que llega por correo, las fechas van en la línea siguiente al título "PERÍODO FACTURADO"
      const i = T.findIndex(t => /PER[IÍ]ODO FACTURADO\s*$/.test(t));
      for (let j = i + 1; i >= 0 && j <= i + 2 && j < T.length; j++) {
        const mm = new RegExp('^' + DATE4 + '\\s+' + DATE4 + '\\s*$').exec(T[j]);
        if (mm) { r.desde = d4(mm[1]); r.hasta = d4(mm[2]); break; }
      }
    }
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
    const reCuota = /(\d{2}\/\d{2}\/\d{2}(?:\d{2})?)\s+(.+?)\s+(CUOTA FIJA|CUOTA COMERCIO|N\/CUOTAS PRECIO|(?:DOS|TRES|CUATRO|SEIS|DOCE) CUOTAS PREC\w*|[A-Z\/]*CUOTAS?\s[A-Z\/]+)\s+(\d+,\d+)\s*%\s+\$\s?(-?[\d.]+)\s+\$\s?(-?[\d.]+)\s+(\d{2})\/(\d{2})\s+\$\s?(-?[\d.]+)\s*$/;
    const reSimple = /^(?:(.*?)\s+)?(\d{2}\/\d{2}\/\d{2}(?:\d{2})?)\s+(.+?)\s+\$\s?(-?[\d.]+)\s*$/;
    let card = r.tarjeta || '', sec = '', on = false;
    r.movs = []; r.cargos = [];
    for (const t of T) {
      if (/2\.\s*PER[IÍ]ODO ACTUAL/.test(t)) { on = true; continue; }
      if (/III\.\s*INFORMACI[OÓ]N DE PAGO/.test(t)) on = false;
      // El cupón de pago al pie de cada página no es un movimiento; la lista sigue en "2.PERÍODO ACTUAL" de la página siguiente
      if (/COMPROBANTE DE PAGO|^EMISOR\b/.test(t)) on = false;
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
    if (!r.fecha) r.fecha = r.hasta;
    r.ok = !!(r.hasta && r.movs.length);
    return r;
  }

  /** Lee movimientos copiados desde la web de un banco (texto pegado). Formato general por línea:
      [fecha] descripción [n/N] monto — la fecha puede venir solo en la primera compra de cada día.
      "+$" es un abono (se guarda en negativo). Se omiten pagos de la tarjeta, saldos y encabezados. */
  function parsePaste(text) {
    const out = [], skip = [];
    let date = '';
    const fecha = /(?:^|\s)(\d{1,2})[\/-](\d{1,2})[\/-](\d{4}|\d{2})(?=\s|$)/;
    const monto = /([+-])?\s?\$\s?(-?[\d.]+(?:,\d{1,2})?)|(?:^|\s)([+-])?(\d{1,3}(?:\.\d{3})+|\d+)(?=\s*$)/g;
    for (const raw of String(text || '').split(/\r?\n/)) {
      let t = raw.replace(/\u00a0/g, ' ').replace(/\t+/g, '  ').trim();
      if (!t) continue;
      const f = fecha.exec(t);
      if (f) {
        const y = f[3].length == 2 ? '20' + f[3] : f[3];
        date = `${y}-${f[2].padStart(2, '0')}-${f[1].padStart(2, '0')}`;
        t = (t.slice(0, f.index) + ' ' + t.slice(f.index + f[0].length)).trim();
      }
      const ms = [...t.matchAll(monto)];
      if (!ms.length || !date) { if (t) skip.push(raw); continue; }
      const m = ms[ms.length - 1];
      const sign = m[1] || m[3] || '';
      const val = +String(m[2] || m[4]).replace(/\./g, '').replace(',', '.');
      let desc = t.slice(0, m.index).trim();
      let cuota = null, cuotas = null;
      const c = /\s(\d{1,2})\/(\d{1,2})$/.exec(' ' + desc);
      if (c && +c[2] >= 1 && +c[1] <= +c[2]) { cuota = +c[1]; cuotas = +c[2]; desc = desc.slice(0, -c[0].length + 1).trim(); }
      desc = desc.replace(/\s{2,}/g, ' ').trim();
      if (!desc || !val || /^(fecha|detalle|descripci[oó]n)\b/i.test(desc) || /^(PAGO|SALDO|MONTO CANCELADO|PAGO EN EFECTIVO|PAGO TARJETA)\b/i.test(desc) && !/\*/.test(desc)) { skip.push(raw); continue; }
      out.push({ date, desc, monto: Math.round(sign == '+' ? -val : val), cuota, cuotas });
    }
    return { movs: out, skip };
  }

  async function read(data, password) {
    const pdf = await open(data, password);
    const L = await lines(pdf);
    const r = parse(L);
    r._lines = L.map(l => l.text);
    return r;
  }

  return { read, parse, lines, parsePaste };
})();
