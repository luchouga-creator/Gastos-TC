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
    let claves = String(password || '').split(/[\s,;]+/).filter(Boolean);
    // La cartola de Scotiabank usa solo los últimos 4 dígitos: se prueban también, sin pedir otra clave.
    claves = [...new Set(claves.concat(claves.filter(c => c.length > 4).map(c => c.slice(-4))))];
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

  /** Las cartolas escriben "APELLIDO APELLIDO NOMBRE NOMBRE": se deja nombre primero, como en el resto de la app. */
  const nombrePrimero = s => { const w = s.split(/\s+/); return w.length == 4 ? [w[2], w[3], w[0], w[1]].join(' ') : s; };

  /** Cartola de cuenta corriente Santander (PDF mensual por correo). Cargo, abono y saldo se distinguen por la columna. */
  function parseCartolaSantander(L) {
    const T = L.map(l => l.text);
    const per = T.map(t => /(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2})\/(\d{2})\/(\d{4})\s+\d+\s+de\s+\d+/i.exec(t)).find(Boolean);
    const r = { ok: false, kind: 'cuenta', banco: 'Santander', tipo: 'Cuenta corriente', moneda: 'CLP', movs: [] };
    if (!per) return r;
    r.desde = `${per[3]}-${per[2]}-${per[1]}`; r.hasta = `${per[6]}-${per[5]}-${per[4]}`;
    // El nombre va cerca del encabezado "CUENTA CORRIENTE" (antes o después del número de cuenta, según el año del formato).
    const iC = T.findIndex(t => /CUENTA CORRIENTE/i.test(t));
    const tit = iC >= 0 && T.slice(iC + 1, iC + 4).find(t => /^[A-ZÁÉÍÓÚÑ]+(\s+[A-ZÁÉÍÓÚÑ]+){2,}$/.test(t.trim()));
    if (tit) r.titular = nombrePrimero(tit.trim());
    const num = T.map(t => /^(\d-\d{3}-\d{2}-\d{5}-\d)\b/.exec(t)).find(Boolean); r.cuenta = num ? num[1].replace(/\D/g, '') : '';
    let col = null, on = false;
    const n = s => +s.replace(/\./g, '').replace(',', '.');
    for (const l of L) {
      const t = l.text;
      if (/^CARGOS\s+ABONOS/i.test(t)) { const c = l.items.find(i => /^CARGOS$/i.test(i.s)), a = l.items.find(i => /^ABONOS$/i.test(i.s)); if (c && a) col = { c: c.x + c.w / 2, a: a.x + a.w / 2 }; on = true; continue; }
      if (/^Resumen de Comisiones|^INFORMACION DE CUENTA/i.test(t)) { on = false; continue; }
      const fs = /^SALDO INICIAL/i.test(t) && L[L.indexOf(l) + 1];
      if (fs) { const v = fs.text.split(/\s+/); if (v.length >= 7) { r.saldoInicial = n(v[0]); r.saldoFinal = n(v[v.length - 1]); } }
      if (!on || !col) continue;
      const d = /^(\d{2})\/(\d{2})\b/.exec(t); if (!d) continue;
      let y = +per[6]; if (`${y}-${d[2]}-${d[1]}` > r.hasta) y--;
      const date = `${y}-${d[2]}-${d[1]}`, desc = [], m = { date, cargo: 0, abono: 0, saldo: null };
      const half = (col.a - col.c) / 2;
      l.items.forEach((it, k) => {
        const mid = it.x + it.w / 2;
        if (/^-?[\d.]+(,\d+)?$/.test(it.s) && /\./.test(it.s) || (/^\d{1,3}$/.test(it.s) && mid > col.c - half)) {
          if (mid > col.a + half) m.saldo = n(it.s); else if (mid > col.c + half) m.abono = n(it.s); else if (mid > col.c - half) m.cargo = n(it.s); else desc.push(it.s);
        } else if (k == 0) { const s = it.s.replace(/^\d{2}\/\d{2}\s*/, '').split(/\s+/); s.shift(); if (s.length) desc.push(s.join(' ')); }
        else if (it.x >= 108 && it.x < col.c - half - 20 && !(it.x > 300 && /^\d+$/.test(it.s))) desc.push(it.s);
      });
      m.desc = desc.join(' ').replace(/\s+/g, ' ').trim().replace(/(?<!N°\s?)\s\d{6,8}$/, '');
      if (m.desc && (m.cargo || m.abono)) r.movs.push(m);
    }
    // Más reciente primero, como las otras cartolas ("ord" 0 = el último del día).
    r.movs.reverse().forEach((m, i) => m.ord = i);
    r.ok = r.movs.length > 0;
    return r;
  }

  /** Cartola de cuenta vista Santander ("Cuentamática", PDF mensual por correo): columnas CHEQUES Y CARGOS, DEPOSITOS Y ABONOS
      y SALDO; la fecha va solo en el primer movimiento de cada día y cada día cierra con una línea "--- Saldo Dia ---". */
  function parseCartolaVista(L) {
    const T = L.map(l => l.text);
    const per = T.map(t => /(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2})\/(\d{2})\/(\d{4})\s+\d+\s+de\s+\d+/i.exec(t)).find(Boolean);
    const r = { ok: false, kind: 'cuenta', banco: 'Santander', tipo: 'Cuenta vista', moneda: 'CLP', movs: [] };
    if (!per) return r;
    r.desde = `${per[3]}-${per[2]}-${per[1]}`; r.hasta = `${per[6]}-${per[5]}-${per[4]}`;
    const tit = T.slice(0, 6).find(t => /^[A-ZÁÉÍÓÚÑ]+(\s+[A-ZÁÉÍÓÚÑ]+){2,}$/.test(t.trim()) && !/CUENTAM[AÁ]TICA|VISTA/i.test(t));
    if (tit) r.titular = nombrePrimero(tit.trim());
    const num = T.map(t => /^(\d-\d{3}-\d{2}-\d{5}-\d)\b/.exec(t)).find(Boolean); r.cuenta = num ? num[1].replace(/\D/g, '') : '';
    const n = s => +s.replace(/\./g, '').replace(',', '.');
    const iR = T.findIndex(t => /^Saldo Inicial\b.*Saldo Final$/i.test(t));
    if (iR >= 0) { const v = (T[iR + 1] || '').split(/\s+/); if (v.length >= 4) { r.saldoInicial = n(v[0]); r.saldoFinal = n(v[v.length - 1]); } }
    let col = null, on = false, date = '', last = null;
    const AMT = /^[\d.]+(,\d+)?$/;
    for (const l of L) {
      const t = l.text;
      if (/^FECHA\b.*\bCHEQUES\b.*\bDEPOSITOS\b.*\bSALDO\b/i.test(t)) {
        const c = l.items.find(i => /^CHEQUES$/i.test(i.s)), a = l.items.find(i => /^DEPOSITOS$/i.test(i.s)), s = l.items.find(i => /^SALDO$/i.test(i.s));
        if (c && a && s) { const m = i => i.x + i.w / 2; col = { ca: (m(c) + m(a)) / 2, as: (m(a) + m(s)) / 2, d: m(c) - 40 }; on = true; }
        continue;
      }
      if (/^Resumen de Comisiones|^MENSAJES/i.test(t)) { on = false; continue; }
      if (!on || !col) continue;
      if (/^-+\s*Saldo Dia\s*-+/i.test(t)) { const v = l.items[l.items.length - 1]; if (last && last.saldo == null && AMT.test(v.s)) last.saldo = n(v.s); continue; }
      const d = /^(\d{2})\/(\d{2})$/.exec(l.items[0].s);
      if (d) { let y = +per[6]; if (`${y}-${d[2]}-${d[1]}` > r.hasta) y--; date = `${y}-${d[2]}-${d[1]}`; }
      if (!date) continue;
      const m = { date, cargo: 0, abono: 0, saldo: null }, desc = [];
      for (const it of l.items) {
        const mid = it.x + it.w / 2;
        if (AMT.test(it.s) && /\./.test(it.s) && mid > col.d) { if (mid > col.as) m.saldo = n(it.s); else if (mid > col.ca) m.abono = n(it.s); else m.cargo = n(it.s); }
        else if (it.x >= 150 && mid < col.d) desc.push(it.s);
      }
      // Primero viene el RUT o número de cuenta del destinatario, que no es parte del nombre.
      if (desc.length > 1 && /^\d{7,}[\dK]?$/i.test(desc[0])) desc.shift();
      m.desc = desc.join(' ').replace(/\s+/g, ' ').trim();
      if (m.desc && (m.cargo || m.abono)) { r.movs.push(m); last = m; }
    }
    r.movs.reverse().forEach((m, i) => m.ord = i);
    r.ok = r.movs.length > 0;
    return r;
  }

  /** Cartola de cuenta corriente Scotiabank (PDF mensual por correo): fechas "02 / NOV", columnas CARGO, ABONO y SALDO DIARIO. */
  function parseCartolaScotia(L) {
    const T = L.map(l => l.text), MES = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SEP: 9, OCT: 10, NOV: 11, DIC: 12 };
    const r = { ok: false, kind: 'cuenta', banco: 'Scotiabank', tipo: 'Cuenta corriente', moneda: 'CLP', movs: [] };
    const fd = (d, m, y) => `${y}-${String(MES[m.toUpperCase()] || 0).padStart(2, '0')}-${d.padStart(2, '0')}`;
    const per = T.map(t => /(\d{2})\/([A-Z]{3})\/(\d{4})\s+(\d{2})\/([A-Z]{3})\/(\d{4})/i.exec(t)).find(Boolean);
    if (!per) return r;
    r.desde = fd(per[1], per[2], per[3]); r.hasta = fd(per[4], per[5], per[6]);
    const num = T.map(t => /^(\d-\d{4}-\d{5}-\d{2})\b/.exec(t)).find(Boolean); r.cuenta = num ? num[1].replace(/\D/g, '') : '';
    const tit = T.map(t => /SR\(A\):\s*(.+)$/i.exec(t)).find(Boolean); r.titular = tit ? nombrePrimero(tit[1].trim()) : '';
    const n = s => +s.replace(/\./g, '').replace(',', '.');
    const iR = T.findIndex(t => /^SALDO ANTERIOR/i.test(t));
    if (iR >= 0) { const v = (T[iR + 1] || '').split(/\s+/); if (v.length >= 4) { r.saldoInicial = n(v[0]); r.saldoFinal = n(v[v.length - 1]); } }
    let col = null, on = false;
    for (const l of L) {
      const t = l.text;
      if (/^FECHA\b.*\bCARGO\b.*\bABONO\b/i.test(t)) { const c = l.items.find(i => /^CARGO$/i.test(i.s)), a = l.items.find(i => /^ABONO$/i.test(i.s)); if (c && a) col = { c: c.x + c.w / 2, a: a.x + a.w / 2 }; on = true; continue; }
      if (/^Resumen de Comisiones|^INFORMESE/i.test(t)) { on = false; continue; }
      if (!on || !col) continue;
      const d = /^(\d{2})\s*\/\s*([A-Z]{3})\s+(.*)$/i.exec(l.items[0].s); if (!d) continue;
      let y = +per[6], date = fd(d[1], d[2], y); if (date > r.hasta) date = fd(d[1], d[2], y - 1);
      const m = { date, desc: d[3].trim(), cargo: 0, abono: 0, saldo: null }, half = (col.a - col.c) / 2;
      l.items.slice(1).forEach(it => {
        if (!/^[\d.]+(,\d+)?$/.test(it.s) || /^0+$/.test(it.s) && it.x < col.c - half) return;
        const mid = it.x + it.w / 2;
        if (mid > col.a + half) m.saldo = n(it.s); else if (mid > col.c + half) m.abono = n(it.s); else if (mid > col.c - half) m.cargo = n(it.s);
      });
      if (m.cargo || m.abono) r.movs.push(m);
    }
    r.movs.reverse().forEach((m, i) => m.ord = i);
    r.ok = r.movs.length > 0;
    return r;
  }

  function parse(L) {
    const T = L.map(l => l.text);
    if (T.some(t => /^ESTADO DE CUENTA CORRIENTE/i.test(t)) && T.some(t => /SCOTIABANK/i.test(t) || /^SR\(A\):/i.test(t))) return parseCartolaScotia(L);
    if (T.some(t => /CARTOLA DESDE HASTA/i.test(t)) && T.some(t => /^ESTADO CUENTAM[AÁ]TICA|^CUENTA VISTA/i.test(t)) && T.some(t => /^FECHA\b.*\bCHEQUES\b.*\bDEPOSITOS\b/i.test(t))) return parseCartolaVista(L);
    if (T.some(t => /CARTOLA DESDE HASTA/i.test(t)) && T.some(t => /^CUENTA CORRIENTE|CUENTA CORRIENTE ML/i.test(t))) return parseCartolaSantander(L);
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
  /** Web de Cencosud Scotiabank: al copiar la tabla queda un dato por línea (fecha, comercio, tipo de tarjeta,
      cuotas, tasa, monto) con líneas de imágenes entre medio. Un "+" en el monto es un abono o devolución. */
  function parseVertical(lines) {
    const out = [], skip = [];
    const isDate = /^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4}|\d{2})$/;
    let cur = null;
    const close = () => {
      if (!cur) return;
      if (cur.monto == null || !cur.desc || /^(PAGO|SALDO|MONTO CANCELADO|PAGO EN EFECTIVO|PAGO TARJETA)\b/i.test(cur.desc)) skip.push(cur.raw.join(' · '));
      else out.push({ date: cur.date, desc: cur.desc, monto: cur.monto, cuota: cur.cuota, cuotas: cur.cuotas });
      cur = null;
    };
    for (const raw of lines) {
      const t = raw.replace(/\u00a0/g, ' ').trim();
      if (!t || /^imagen\b/i.test(t)) continue;
      const f = isDate.exec(t);
      if (f) { close(); const y = f[3].length == 2 ? '20' + f[3] : f[3]; cur = { date: `${y}-${f[2].padStart(2, '0')}-${f[1].padStart(2, '0')}`, desc: '', monto: null, cuota: null, cuotas: null, raw: [t] }; continue; }
      if (!cur) { skip.push(raw); continue; }
      cur.raw.push(t);
      const m = /^([+-])?\s?\$\s?([\d.]+(?:,\d{1,2})?)$/.exec(t);
      if (m) { const v = Math.round(+m[2].replace(/\./g, '').replace(',', '.')); cur.monto = m[1] == '+' ? -v : v; continue; }
      if (/^[\d.,]+\s?%$/.test(t) || /^(titular|adicional)\b/i.test(t)) continue;
      const c = /^(\d{1,2})(?:\s*\/\s*(\d{1,2}))?$/.exec(t);
      if (c && cur.desc) { const a = +c[1], b = +c[2] || 0; if (b) { cur.cuota = a; cur.cuotas = b; } else if (a > 1) cur.cuotas = a; continue; }
      if (!cur.desc) cur.desc = t.replace(/,\s*[^,]+,\s*(cl|chl|chile)$/i, '').replace(/\s{2,}/g, ' ').trim().toUpperCase();
    }
    close();
    return { movs: out, skip };
  }

  function parsePaste(text) {
    const lines = String(text || '').split(/\r?\n/);
    // Formato de un dato por línea: varias líneas que son solo una fecha y varias que son solo un monto.
    const soloFecha = lines.filter(l => /^\s*\d{1,2}[\/-]\d{1,2}[\/-](\d{4}|\d{2})\s*$/.test(l)).length;
    const soloMonto = lines.filter(l => /^\s*[+-]?\s?\$\s?[\d.]+(,\d{1,2})?\s*$/.test(l)).length;
    if (soloFecha >= 2 && soloMonto >= soloFecha * 0.8) return parseVertical(lines);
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

  /** Movimientos de una cuenta (corriente o vista) copiados desde la web de Santander. Cada línea, separada por tabulaciones:
      "21/1221 de diciembre de 2026  Cargo  Detalle  -$10.000menos diez mil pesos  [+$abono…]  $4.045.910cuatro millones…".
      Los montos traen su lectura en palabras pegada: se toma solo la cifra. El signo o la columna dicen si es cargo o abono. */
  function parsePasteCuenta(text, hoy) {
    const today = hoy || new Date().toISOString().slice(0, 10);
    const amt = s => { const m = /^\s*([+-])?\s?\$\s?([\d.]+)(?:,\d+)?/.exec(s || ''); return m ? { sign: m[1] || '', v: +m[2].replace(/\./g, '') } : null; };
    const movs = [], skip = [];
    let head = null;
    for (const raw of String(text || '').split(/\r?\n/)) {
      if (!raw.trim()) continue;
      const c = raw.replace(/\u00a0/g, ' ').split('\t').map(s => s.trim());
      if (/^fecha$/i.test(c[0])) { head = c.map(s => s.toLowerCase()); continue; }
      const f = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?/.exec(c[0] || '');
      if (!f || c.length < 3) { skip.push(raw); continue; }
      // "01/121 de diciembre de 2026": día y mes salen del "01/12" (el texto en palabras viene pegado); de las palabras solo el año.
      const sp = /\bde (\d{4})\s*$/i.exec(c[0]);
      let y = sp ? +sp[1] : f[3] ? +(f[3].length == 2 ? '20' + f[3] : f[3]) : +today.slice(0, 4);
      const dd = f[1].padStart(2, '0'), mm = f[2].padStart(2, '0');
      // Sin año: en fin de semana o feriado el banco fecha el movimiento en el próximo día hábil, que puede ser unos días después de hoy (y del año siguiente).
      if (!sp && !f[3]) { const lim = new Date(Date.parse(today) + 10 * 864e5).toISOString().slice(0, 10); y = +lim.slice(0, 4); if (`${y}-${mm}-${dd}` > lim) y--; }
      const date = `${y}-${mm}-${dd}`;
      // Columnas: con encabezado se usan por nombre; sin él, "Tipo" (Cargo/Abono) es opcional y el detalle es el primer texto que no es monto.
      const col = rx => head ? head.findIndex(h => rx.test(h)) : -1;
      let iT = col(/^tipo/), iD = col(/detalle|descrip|glosa/), iC = col(/cargo/), iA = col(/abono/), iS = col(/saldo/);
      if (iD < 0) { iT = /^(cargo|abono)$/i.test(c[1]) ? 1 : -1; iD = iT == 1 ? 2 : 1; }
      const desc = (c[iD] || '').replace(/\s+/g, ' ').trim();
      let cargo = 0, abono = 0, saldo = null;
      if (iC >= 0 || iA >= 0) { const a = amt(c[iC]), b = amt(c[iA]); if (a) cargo = a.v; if (b) abono = b.v; }
      else {
        const ms = c.slice(iD + 1).map(amt).filter(Boolean);
        if (ms[0]) { const tipo = iT >= 0 ? c[iT] : ''; if (/^abono/i.test(tipo) || (!/^cargo/i.test(tipo) && ms[0].sign == '+')) abono = ms[0].v; else cargo = ms[0].v; }
        if (ms.length > 1) saldo = ms[ms.length - 1].v;
      }
      if (iS >= 0) { const s = amt(c[iS]); if (s) saldo = s.v; }
      if (!desc || !(cargo || abono)) { skip.push(raw); continue; }
      movs.push({ date, desc, cargo, abono, saldo });
    }
    // Como en las cartolas: "ord" 0 = el más reciente del día (la web lista del más nuevo al más antiguo).
    if (movs.length > 1 && movs[0].date < movs[movs.length - 1].date) movs.reverse();
    movs.forEach((m, i) => m.ord = i);
    return { ok: movs.length > 0, movs, skip };
  }

  /* ---------- Excel (.xlsx) y CSV de la cuenta corriente ---------- */
  /** Abre un .xlsx (zip) con las herramientas del navegador y devuelve las filas de la primera hoja.
      Las celdas numéricas vienen como número; el resto como texto. */
  async function readSheet(bytes) {
    if (bytes[0] != 0x50 || bytes[1] != 0x4b) {
      // No es zip: se trata como CSV o texto separado por tabulación / punto y coma.
      const text = new TextDecoder(/\uFFFD/.test(new TextDecoder().decode(bytes)) ? 'windows-1252' : 'utf-8').decode(bytes);
      return text.split(/\r?\n/).map(l => l.split(/\t|;/).map(c => c.replace(/^"|"$/g, '').trim()));
    }
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let e = bytes.length - 22; while (e >= 0 && dv.getUint32(e, true) != 0x06054b50) e--;
    if (e < 0) throw new Error('El archivo no es un Excel (.xlsx) válido');
    const files = {}; let p = dv.getUint32(e + 16, true);
    for (let i = 0, n = dv.getUint16(e + 10, true); i < n; i++) {
      const nl = dv.getUint16(p + 28, true);
      files[new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl))] = { method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) };
      p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
    }
    const get = async name => {
      const f = files[name]; if (!f) return '';
      const s = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true), raw = bytes.subarray(s, s + f.size);
      if (f.method == 0) return new TextDecoder().decode(raw);
      return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
    const X = s => new DOMParser().parseFromString(s, 'application/xml');
    const tag = (n, t) => [...n.getElementsByTagName(t)];
    const ss = tag(X(await get('xl/sharedStrings.xml') || '<sst/>'), 'si').map(si => tag(si, 't').map(t => t.textContent).join(''));
    const sheet = Object.keys(files).filter(k => /^xl\/worksheets\/sheet\d*\.xml$/.test(k)).sort((a, b) => a.length - b.length || a.localeCompare(b))[0];
    if (!sheet) throw new Error('El Excel no tiene hojas');
    return tag(X(await get(sheet)), 'row').map(r => {
      const out = [];
      for (const c of tag(r, 'c')) {
        const col = (c.getAttribute('r') || '').replace(/\d+/g, '').split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
        const t = c.getAttribute('t'), v = (tag(c, 'v')[0] || {}).textContent;
        out[col < 0 ? out.length : col] = t == 's' ? ss[+v] : t == 'inlineStr' ? tag(c, 't').map(x => x.textContent).join('') : t == 'str' || t == 'b' || t == 'e' ? v : v == null || v === '' ? '' : +v;
      }
      return Array.from(out, x => x ?? '');
    });
  }

  /** Lee la cartola de una cuenta (corriente o vista): busca la fila de encabezados (Fecha, Detalle, Cargo, Abono, Saldo)
      y el número de cuenta y titular en las filas de arriba. */
  function parseCuenta(rows) {
    const low = r => r.map(c => String(c).toLowerCase());
    const h = rows.findIndex(r => { const L = low(r); return L.some(c => /^fecha/.test(c)) && L.some(c => /detalle|descrip|glosa/.test(c)) && L.some(c => /cargo|abono|monto|d[eé]bito/.test(c)); });
    if (h < 0) return { ok: false };
    const H = low(rows[h]), col = rx => H.findIndex(c => rx.test(c));
    const iF = col(/^fecha/), iD = col(/detalle|descrip|glosa/), iC = col(/cargo|d[eé]bito|egreso|giro/), iA = col(/abono|cr[eé]dito|ingreso|dep[oó]sito/), iS = col(/saldo/);
    const iM = iC < 0 && iA < 0 ? col(/monto/) : -1;
    const num = v => typeof v == 'number' ? v : +String(v || '').replace(/[$\s.]/g, '').replace(',', '.') || 0;
    const fecha = v => {
      if (typeof v == 'number' && v > 20000) { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 864e5); return d.toISOString().slice(0, 10); }
      const m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4}|\d{2})\b/.exec(String(v).trim()) || /^(\d{2})(\d{2})(\d{4})$/.exec(String(v).trim());
      return m ? `${m[3].length == 2 ? '20' + m[3] : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
    };
    let cuenta = '', tipo = 'Cuenta corriente', titular = '';
    for (const r of rows.slice(0, h)) for (const c of r) {
      const m = /(cuenta\s+(?:corriente|vista|rut|de ahorro)?|cta\.?\s*cte\.?)[^:\d]*:?\s*([\d-]{4,})/i.exec(String(c));
      if (m) { cuenta = m[2].replace(/\D/g, ''); tipo = /vista|rut/i.test(m[1]) ? 'Cuenta vista' : /ahorro/i.test(m[1]) ? 'Cuenta de ahorro' : 'Cuenta corriente'; }
      else if (!titular && /^[A-Za-zÁÉÍÓÚÑáéíóúñ ]{6,}$/.test(String(c).trim())) titular = String(c).trim();
    }
    const movs = [];
    rows.slice(h + 1).forEach((r, k) => {
      const date = fecha(r[iF]), desc = String(r[iD] ?? '').replace(/\s+/g, ' ').trim();
      if (!date || !desc) return;
      let cargo = iC >= 0 ? Math.abs(num(r[iC])) : 0, abono = iA >= 0 ? Math.abs(num(r[iA])) : 0;
      if (iM >= 0) { const v = num(r[iM]); if (v < 0) cargo = -v; else abono = v; }
      if (!cargo && !abono) return;
      movs.push({ date, desc, cargo: Math.round(cargo), abono: Math.round(abono), saldo: iS >= 0 && r[iS] !== '' ? Math.round(num(r[iS])) : null, ord: k });
    });
    // "ord" 0 = el más reciente dentro del mismo día (la cartola puede venir de la más nueva a la más antigua o al revés).
    if (movs.length > 1 && movs[0].date < movs[movs.length - 1].date) movs.forEach((m, i) => m.ord = movs.length - 1 - i);
    else movs.forEach((m, i) => m.ord = i);
    const all = rows.map(r => r.join(' ')).join(' ');
    const banco = /scotiabank/i.test(all) ? 'Scotiabank' : /santander/i.test(all) || /monto cargo \(\$\)/i.test(H.join(' ')) ? 'Santander' : /\bbci\b/i.test(all) ? 'BCI' : /banco de chile|bancochile/i.test(all) ? 'Banco de Chile' : '';
    return { ok: movs.length > 0, cuenta, tipo, titular, banco, movs };
  }

  async function read(data, password) {
    const pdf = await open(data, password);
    const L = await lines(pdf);
    const r = parse(L);
    r._lines = L.map(l => l.text);
    return r;
  }

  return { read, parse, lines, parsePaste, parsePasteCuenta, readSheet, parseCuenta };
})();
