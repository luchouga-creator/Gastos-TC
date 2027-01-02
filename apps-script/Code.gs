/**
 * Gastos TC — servidor en Google Apps Script.
 *
 * Guarda los datos en esta Hoja de cálculo, lee de Gmail (solo lectura) las
 * notificaciones de compra que envía IFTTT y los estados de cuenta de Santander,
 * las boletas de servicios y los comprobantes de Servipag, recibe avisos de compra directo del teléfono (MacroDroid),
 * y envía alertas por correo cuando una categoría se acerca a su límite.
 *
 * Primera vez: ejecuta la función `instalar` desde el editor (botón ▶) y acepta
 * los permisos. Luego Implementar → Nueva implementación → Aplicación web.
 */

const TABLAS = {
  Movimientos: ['id', 'date', 'time', 'merchant', 'amount', 'cat', 'cuotas', 'cuotaVal', 'ini', 'cyc', 'defer', 'fixedId', 'note', 'card', 'src', 'ignore', 'hidden', 'by', 'stmt', 'usd', 'mid', 'created', 'updated'],
  Categorias: ['id', 'name', 'color', 'limit', 'kw', 'order'],
  Fijos: ['id', 'name', 'amount', 'day', 'cat', 'match'],
  Reglas: ['id', 'cat', 'm'],
  Estados: ['id', 'fecha', 'desde', 'hasta', 'proxDesde', 'proxHasta', 'pagarHasta', 'total', 'minimo', 'cupo', 'cupoUsado', 'saldoCuotas', 'vencimientos', 'tarjeta', 'moneda', 'banco', 'msgId', 'filename', 'subject', 'estado', 'nota', 'resumen', 'updated'],
  Boletas: ['id', 'tipo', 'empresa', 'nombre', 'grupo', 'alias', 'monto', 'fecha', 'vence', 'via', 'mid', 'created'],
  Config: ['id', 'value']
};
const NUMEROS = new Set(['amount', 'cuotas', 'cuotaVal', 'defer', 'limit', 'order', 'day', 'total', 'minimo', 'cupo', 'cupoUsado', 'saldoCuotas', 'usd', 'monto', 'created', 'updated']);
const BOOLEANOS = new Set(['ignore', 'hidden']);
const JSONS = new Set(['vencimientos', 'resumen']);

const CATEGORIAS_INICIALES = [
  ['dividendo', 'Dividendo', '#2457d6', ''],
  ['basicos', 'Gastos básicos', '#15aabf', 'ENEL,CGE,AGUAS ANDINAS,ESSBIO,ESVAL,METROGAS,ABASTIBLE,LIPIGAS,GASCO,VTR,MOVISTAR,ENTEL,WOM,CLARO,GTD,MUNDO PACIFICO,GASTO COMUN,EDIPRO,COMUNIDAD FELIZ,COMUNIDADFELIZ'],
  ['isapre', 'Isapre y salud', '#9c36b5', 'ISAPRE,COLMENA,CONSALUD,BANMEDICA,CRUZ BLANCA,VIDA TRES,NUEVA MASVIDA,ESENCIAL,INTEGRAMEDICA,CENTROMEDICO,CONSULTAS MEDICAS,CLINICA'],
  ['bencina', 'Bencina y autos', '#f08c00', 'COPEC,SHELL,PETROBRAS,ARAMCO,ENEX,TERPEL,PRONTO,PARKING,ESTACIONAMIENTOS,SABA,AUTOPAGO PARK,REPUBLIC PARKING,CENTRAL PARKING,UBER TRIP,EST'],
  ['subs', 'Suscripciones', '#5f3dc4', 'NETFLIX,SPOTIFY,YOUTUBE,GOOGLE PLAY,GOOGLE,APPLE,DISNEY,HBO,PRIME VIDEO,AMAZON PRIME,PARAMOUNT,ICLOUD,OPENAI,ANTHROPIC,MICROSOFT,KUANTO,SEGUROS CENCOSUD'],
  ['colegio', 'Colegio', '#e0b000', 'COLEGIO,COLEGIOS,ESCUELA'],
  ['farmacia', 'Farmacia', '#20c997', 'CRUZ VERDE,C VERDE,SALCOBRAND,AHUMADA,DR SIMI,FARMACIA,FARMACIAS,KNOP'],
  ['verduras', 'Verduras (feria)', '#66a80f', 'FERIA,VERDULERIA,FRUTERIA,FRUTOS SECOS,PALTAS,FRUTOS PAZ'],
  ['super', 'Supermercado', '#a61e4d', 'JUMBO,LIDER,HIP LIDER,UNIMARC,SANTA ISABEL,STA ISABEL,SANTAISABEL,TOTTUS,ACUENTA,ALVI,OK MARKET,OXXO'],
  ['compras', 'Compras (mall)', '#e64980', 'MALL,PARQUE ARAUCO,RIPLEY,FALABELLA,PARIS,DECATHLON,H M,HYM,ZARA,MERCADOLIBRE,MERCADO LIBRE,ABCDIN,LA POLAR,SODIMAC,EASY,IKEA,PUMA,NIKE,TRICOT,OUTLET'],
  ['comida', 'Comida y salidas', '#fd7e14', 'BK,BURGER,MCDONALDS,STARBUCKS,SBX,RAPPI,UBER EATS,PEDIDOSYA,JUAN MAESTRO,DOMINOS,PIZZA,SUSHI,ARAMARK,RESTAURANT,CAFE,COFFEE,DUNKIN,KRISPYKREME,WOK,DULCESVALE'],
  ['universidad', 'Universidad', '#495057', 'UNIVERSIDAD,DUOC,INACAP,UANDES,UAI'],
  ['contribuciones', 'Contribuciones e impuestos', '#7c5e3c', 'TESORERIA,TGR,CONTRIBUCIONES,SII,MUNICIPALID'],
  ['otros', 'Otros', '#adb5bd', '']
];

/* ======================= Instalación ======================= */

function instalar() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(TABLAS).forEach(hoja_);
  const def = ss.getSheetByName('Hoja 1') || ss.getSheetByName('Sheet1');
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);

  if (!leer_('Categorias').length) {
    guardar_('Categorias', CATEGORIAS_INICIALES.map((c, i) => ({ id: c[0], name: c[1], color: c[2], kw: c[3], limit: 0, order: i })));
  }
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('APP_KEY')) props.setProperty('APP_KEY', Utilities.getUuid().replace(/-/g, '').slice(0, 20));
  if (!config_('closeDay')) setConfig_('closeDay', '24');
  if (!config_('alertEmails')) setConfig_('alertEmails', Session.getEffectiveUser().getEmail());

  ScriptApp.getProjectTriggers().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sincronizar').timeBased().everyMinutes(15).create();
  ScriptApp.newTrigger('alertas').timeBased().everyDays(1).atHour(20).create();

  sincronizar();
  Logger.log('Listo. Clave de la app: ' + props.getProperty('APP_KEY'));
  Logger.log('Ahora: Implementar → Nueva implementación → Aplicación web (Ejecutar como: yo, Acceso: cualquier persona).');
}

/** Muestra la clave de la app en el registro de ejecución. */
function verClave() {
  Logger.log('Clave de la app: ' + PropertiesService.getScriptProperties().getProperty('APP_KEY'));
}

/** Muestra lo que hay que pegar en MacroDroid. Esta clave solo sirve para enviar avisos: no permite leer ni borrar datos. */
function claveAvisos() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('AVISO_KEY')) props.setProperty('AVISO_KEY', Utilities.getUuid().replace(/-/g, ''));
  Logger.log('Copia estas 4 líneas en el cuerpo (Content Body) de MacroDroid:\n\naviso ' + props.getProperty('AVISO_KEY') + '\n{not_title}\n{notification}\n{not_text_big}');
}

/** Clave de solo lectura: permite ver los datos, pero no cambiar ni borrar nada. Se crea la primera vez que se pide. */
function claveVer_() {
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('VER_KEY')) props.setProperty('VER_KEY', Utilities.getUuid().replace(/-/g, ''));
  return props.getProperty('VER_KEY');
}

/** Deja sin efecto los enlaces de solo lectura ya enviados (por ejemplo, si se pierde un teléfono). Después se copia uno nuevo en Ajustes. */
function anularSoloLectura() {
  PropertiesService.getScriptProperties().deleteProperty('VER_KEY');
  Logger.log('Listo: los enlaces de solo lectura anteriores ya no funcionan.');
}

/* ======================= API web ======================= */

function doGet() {
  return json_({ ok: true, app: 'Gastos TC', mensaje: 'El servidor está funcionando.' });
}

function doPost(e) {
  const aviso = /^aviso\s+(\S+)\s+([\s\S]*)$/.exec((e.postData && e.postData.contents) || '');
  if (aviso) return json_(recibirAviso_(aviso[1], aviso[2]));
  let b;
  try { b = JSON.parse(e.postData.contents); } catch (x) { return json_({ ok: false, error: 'Solicitud inválida' }); }
  const props = PropertiesService.getScriptProperties();
  const ver = props.getProperty('VER_KEY');
  if (ver && b.key === ver) {
    if (b.action !== 'load') return json_({ ok: false, error: 'Este acceso es de solo lectura', code: 'ro' });
    try { return json_({ ok: true, solo: true, now: Date.now(), data: cargarTodo_() }); } catch (err) { return json_({ ok: false, error: String((err && err.message) || err) }); }
  }
  const key = props.getProperty('APP_KEY');
  if (!key || b.key !== key) return json_({ ok: false, error: 'Clave incorrecta', code: 'key' });
  try {
    switch (b.action) {
      case 'load':
        return json_({ ok: true, now: Date.now(), data: cargarTodo_() });
      case 'put':
        if (!TABLAS[b.table] || !Array.isArray(b.rows)) throw new Error('Tabla inválida');
        conBloqueo_(() => guardar_(b.table, b.rows));
        return json_({ ok: true });
      case 'del':
        if (!TABLAS[b.table] || !Array.isArray(b.ids)) throw new Error('Tabla inválida');
        conBloqueo_(() => borrar_(b.table, b.ids));
        return json_({ ok: true });
      case 'batch':
        conBloqueo_(() => (b.ops || []).forEach(op => {
          if (!TABLAS[op.table]) throw new Error('Tabla inválida');
          if (op.del) borrar_(op.table, op.del); else guardar_(op.table, op.rows || []);
        }));
        return json_({ ok: true });
      case 'sync':
        return json_({ ok: true, result: sincronizar() });
      case 'verkey':
        return json_({ ok: true, clave: claveVer_() });
      case 'pdf':
        return json_({ ok: true, data: pdfEstado_(b.id) });
      default:
        throw new Error('Acción desconocida');
    }
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function conBloqueo_(fn) {
  const lock = LockService.getScriptLock();
  try { lock.waitLock(25000); } catch (x) { throw new Error('La planilla está ocupada. Lo que falta se envía solo en un momento.'); }
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ======================= Hoja de cálculo ======================= */

function hoja_(nombre) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(nombre);
  if (!sh) {
    sh = ss.insertSheet(nombre);
    const h = TABLAS[nombre];
    sh.getRange(1, 1, 1, h.length).setValues([h]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange(1, 1, sh.getMaxRows(), h.length).setNumberFormat('@');
  }
  return sh;
}

function encabezados_(sh) {
  return sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0].map(String);
}

function decodificar_(k, v) {
  if (v === '' || v === null || v === undefined) return undefined;
  if (NUMEROS.has(k)) { const n = Number(v); return isNaN(n) ? undefined : n; }
  if (BOOLEANOS.has(k)) return v === true || v === 'TRUE' || v === 'true' || v === '1';
  if (JSONS.has(k)) { try { return JSON.parse(v); } catch (e) { return undefined; } }
  if (v instanceof Date) return Utilities.formatDate(v, 'America/Santiago', 'yyyy-MM-dd');
  return String(v);
}

function codificar_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

function leer_(nombre) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(nombre);
  if (!sh) return []; // la hoja se crea al guardar la primera fila
  const n = sh.getLastRow();
  if (n < 2) return [];
  const h = encabezados_(sh);
  return sh.getRange(2, 1, n - 1, h.length).getValues().map(r => {
    const o = {};
    h.forEach((k, i) => { const v = decodificar_(k, r[i]); if (v !== undefined) o[k] = v; });
    return o;
  }).filter(o => o.id);
}

/** Inserta o actualiza filas por id. Solo cambia los campos que vienen en cada fila. */
function guardar_(nombre, filas) {
  if (!filas.length) return;
  const sh = hoja_(nombre);
  let h = encabezados_(sh);
  const nuevos = [...new Set(filas.flatMap(f => Object.keys(f)))].filter(k => h.indexOf(k) < 0);
  if (nuevos.length) {
    sh.getRange(1, h.length + 1, sh.getMaxRows(), nuevos.length).setNumberFormat('@');
    sh.getRange(1, h.length + 1, 1, nuevos.length).setValues([nuevos]).setFontWeight('bold');
    h = h.concat(nuevos);
  }
  const n = sh.getLastRow();
  const datos = n > 1 ? sh.getRange(2, 1, n - 1, h.length).getValues() : [];
  const pos = new Map(datos.map((r, i) => [String(r[0]), i]));
  const agregar = [], tocadas = new Set();
  filas.forEach(f => {
    if (!f.id) return;
    const i = pos.get(String(f.id));
    const fila = i === undefined ? h.map(() => '') : i < datos.length ? datos[i] : agregar[i - datos.length];
    if (i < datos.length) tocadas.add(i);
    h.forEach((k, j) => { if (k in f) fila[j] = codificar_(f[k]); });
    if (i === undefined) { pos.set(String(f.id), datos.length + agregar.length); agregar.push(fila); }
  });
  // Solo se escriben las filas que cambiaron, agrupando las seguidas (si son muchos grupos, se escribe de una vez el tramo completo).
  const tramos = [];
  [...tocadas].sort((a, b) => a - b).forEach(i => { const u = tramos[tramos.length - 1]; if (u && i === u[1] + 1) u[1] = i; else tramos.push([i, i]); });
  (tramos.length > 12 ? [[tramos[0][0], tramos[tramos.length - 1][1]]] : tramos).forEach(([a, b]) => sh.getRange(a + 2, 1, b - a + 1, h.length).setValues(datos.slice(a, b + 1)));
  if (agregar.length) sh.getRange(datos.length + 2, 1, agregar.length, h.length).setNumberFormat('@').setValues(agregar);
}

function borrar_(nombre, ids) {
  const sh = hoja_(nombre);
  const n = sh.getLastRow();
  if (n < 2) return;
  const quitar = new Set(ids.map(String));
  const h = encabezados_(sh);
  const datos = sh.getRange(2, 1, n - 1, h.length).getValues();
  const quedan = datos.filter(r => !quitar.has(String(r[0])));
  if (quedan.length === datos.length) return;
  // Primero se escribe lo que queda y después se limpia el sobrante: si algo falla a la mitad, no se pierde nada.
  if (quedan.length) sh.getRange(2, 1, quedan.length, h.length).setValues(quedan);
  sh.getRange(2 + quedan.length, 1, datos.length - quedan.length, h.length).clearContent();
}

function cargarTodo_() {
  const o = {};
  Object.keys(TABLAS).forEach(t => { o[t] = leer_(t); });
  return o;
}

function config_(k) {
  const f = leer_('Config').find(r => r.id === k);
  return f ? f.value : '';
}

function setConfig_(k, v) {
  guardar_('Config', [{ id: k, value: v }]);
}

/* ======================= Categorías ======================= */

function normalizar_(m) {
  return String(m || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/^(MERPAGO|MERCADOPAGO|MP|PAYU|DLO|SUMUP|TUU|PAYPAL|DP|HAULMER|TOKU|PAYSCAN)\s*\*\s*/, '')
    .replace(/[^A-Z0-9]+/g, ' ').trim();
}
function claveRegla_(m) { return normalizar_(m).replace(/ /g, '_').slice(0, 80) || 'x'; }

function adivinarCategoria_(m, cats, reglas) {
  const r = reglas.find(x => x.id === claveRegla_(m));
  if (r && cats.some(c => c.id === r.cat)) return r.cat;
  const N = ' ' + normalizar_(m) + ' ';
  const orden = cats.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  for (const c of orden) for (const k of String(c.kw || '').split(',')) {
    const w = normalizar_(k);
    if (w && N.indexOf(' ' + w + ' ') >= 0) return c.id;
  }
  return cats.some(c => c.id === 'otros') ? 'otros' : (orden[0] || {}).id || 'otros';
}

function gastoFijo_(m, fijos) {
  const N = ' ' + normalizar_(m) + ' ';
  const f = fijos.find(x => { const w = normalizar_(x.match); return w && N.indexOf(' ' + w + ' ') >= 0; });
  return f ? f.id : '';
}

/* ======================= Gmail ======================= */

const RX_COMPRA = /Transacci[oó]n por\s*(US\$|USD|\$)\s*([\d.,]+?)\.?\s+se realiz[oó] (?:una compra|un pago).*?Tarjeta de Cr[eé]dito[^*]*\*{4}(\d{4}) en (.+?)\s*,\s*el (\d{2})-(\d{2})-(\d{4}) a las (\d{2}:\d{2})(?::(\d{2}))?/i;

/** Hora local de Chile, en milisegundos, para compararla con la fecha y hora que trae un aviso. */
const local_ = ms => Date.parse(Utilities.formatDate(new Date(ms), 'America/Santiago', "yyyy-MM-dd'T'HH:mm:ss") + 'Z');
const instante_ = t => Date.parse(t.date + 'T' + t.time + ':00Z');

/** Algunos comercios informan la hora en horario universal (3 o 4 horas más): si el aviso viene "del futuro", se pasa a hora de Chile. */
function horaChile_(t, ref) {
  ref = ref || Date.now();
  const real = local_(ref);
  if (instante_(t) - real < 5 * 6e4) return;
  const d = new Date(instante_(t) - Math.round((ref - real) / 6e4) * 6e4).toISOString();
  t.date = d.slice(0, 10); t.time = d.slice(11, 16);
}

/** Lee la compra que describe un aviso de Santander. Devuelve null si el aviso no es de una compra con tarjeta de crédito. */
function compraDeAviso_(texto, usd, rx, ref) {
  const m = (rx || RX_COMPRA).exec(String(texto || '').replace(/\s+/g, ' '));
  if (!m) return null;
  const esUsd = /US/.test(m[1]);
  // Los decimales pueden venir con coma o con punto ("19,99" o "19.99"); en pesos, ",00" no es parte del monto.
  const dec = /[.,](\d{2})$/.exec(m[2]), entero = Number((dec ? m[2].slice(0, -3) : m[2]).replace(/\D/g, ''));
  const monto = esUsd && dec ? entero + Number(dec[1]) / 100 : entero;
  if (!monto) return null;
  const t = {
    src: 'ifttt', date: `${m[7]}-${m[6]}-${m[5]}`, time: m[8], seg: m[9] || '', card: m[3],
    merchant: m[4].replace(/\s+/g, ' ').trim(), amount: esUsd ? Math.round(monto * usd) : monto,
    usd: esUsd ? monto : '', cuotas: 1, created: Date.now()
  };
  horaChile_(t, ref);
  return t;
}
const claveCompra_ = t => [t.date, t.time || '', t.amount, t.card || ''].join('|');

/**
 * ¿La compra ya está? Devuelve null si es nueva. Si ya está, devuelve los cambios que haya que guardar en esa fila (o {}).
 * - El mismo aviso repetido: igual fecha, hora, monto y tarjeta (los segundos distinguen dos compras iguales seguidas).
 * - Un aviso que llega tarde: la compra ya vino pegada del banco, en el estado de cuenta o anotada a mano. Se le pone la hora
 *   a esa fila, para que una segunda compra igual no se confunda con ella.
 */
function yaEsta_(t, movs) {
  const k = claveCompra_(t);
  if (movs.some(x => claveCompra_(x) === k && (!x.seg || !t.seg || x.seg === t.seg))) return {};
  const mias = new Set(movs.filter(x => x.src === 'ifttt' && x.card).map(x => x.card).concat(t.card));
  const dias = x => Math.abs(Math.round((Date.parse(x.date) - Date.parse(t.date)) / 864e5));
  const junto = m => normalizar_(m).replace(/ /g, '');
  const parecido = x => { const a = junto(x.merchant), b = junto(t.merchant); return a && b && (a.indexOf(b) === 0 || b.indexOf(a) === 0) ? 0 : 1; };
  const x = movs.filter(x => x.date && !x.time && x.tipo !== 'ingreso' && Number(x.amount) === t.amount && x.note !== 'Duplicado oculto' && (
    (x.src === 'estado' && x.date === t.date && (x.card || '') === t.card) ||
    // Lo pegado después de la compra ya la incluía; lo pegado antes es otra compra.
    (x.src === 'pegado' && dias(x) <= 2 && (!x.card || mias.has(x.card)) && x.created && local_(x.created) >= instante_(t)) ||
    (x.src === 'manual' && !x.hidden && dias(x) <= 1 && (!x.card || mias.has(x.card)))))
    .sort((a, b) => dias(a) - dias(b) || parecido(a) - parecido(b))[0];
  if (!x) return null;
  const u = { time: t.time, seg: t.seg };
  if (x.src !== 'estado') u.card = t.card;
  Object.assign(x, u);
  return Object.assign({ id: x.id }, u);
}

/** Un mismo mensaje puede traer varios avisos juntos (el teléfono los agrupa): se separan para leerlos todos. */
const trozos_ = x => String(x || '').replace(/\s+/g, ' ').split(/(?=[Tt]ransacci[oó]n por )|(?<!, ?)(?=\bEl \d{2}-\d{2}-\d{4} )/).filter(p => p.trim());

/* Avisos de las cuentas: giros y compras con débito, y transferencias desde o hacia una cuenta propia. */
const RX_COMPRA_DEB = new RegExp(RX_COMPRA.source.replace('Cr[eé]dito', 'D[eé]bito'), 'i');
const RX_DEBITO = /El (\d{2})-(\d{2})-(\d{4})(?: a las)? (\d{2}:\d{2})(?::\d{2})? se realiz[oó] (?:una? )?(.+?) con (?:su|tu) Tarjeta de D[eé]bito (?:terminada en )?\**(\d{4})(?: en (.+?))? por \$\s*(\d[\d.]*)/i;
const RX_TRANSF = /El (\d{2})-(\d{2})-(\d{4})(?: a las)? (\d{2}:\d{2})((?::\d{2})?) se realiz[oó] una Transferencia (desde|hacia) (?:tu|su) cuenta (\d{4,}) por (?:\$|USD|CLP)\s*(\d[\d.]*)/i;

/** Lee un aviso de movimiento de cuenta. "av" lo marca como aviso: la cartola o lo pegado después le pone el nombre real. */
function cuentaDeAviso_(texto, usd) {
  texto = String(texto || '').replace(/\s+/g, ' ');
  const pesos = v => Number(v.replace(/\D/g, ''));
  let t = null, seg = '';
  let m = RX_TRANSF.exec(texto);
  if (m) {
    const inc = /hacia/i.test(m[6]);
    seg = m[5];
    t = { date: `${m[3]}-${m[2]}-${m[1]}`, time: m[4], tipo: inc ? 'ingreso' : 'gasto', card: 'cta' + m[7].slice(-4), amount: pesos(m[8]), merchant: inc ? 'Transferencia recibida' : 'Transferencia enviada', av: 'transf' };
  } else if ((m = RX_DEBITO.exec(texto))) {
    const que = /giro/i.test(m[5]) ? 'Giro en Cajero Automatico' : (m[7] || m[5].replace(/^(compra|pago)( online)?( en)? /i, '')).trim();
    t = { date: `${m[3]}-${m[2]}-${m[1]}`, time: m[4], tipo: 'gasto', card: '', amount: pesos(m[8]), merchant: que, av: 'debito ' + m[6] };
  } else if ((m = compraDeAviso_(texto, usd, RX_COMPRA_DEB))) {
    seg = m.seg;
    t = { date: m.date, time: m.time, tipo: 'gasto', card: '', amount: m.amount, merchant: m.merchant, av: 'debito ' + m.card };
  }
  if (!t || !t.amount) return null;
  t.id = 'na' + (t.date + t.time + seg).replace(/\D/g, '') + '_' + t.amount + '_' + (t.card || t.av.slice(-4)) + (t.tipo === 'ingreso' ? 'i' : 'g');
  return Object.assign(t, { src: 'cuenta', cuotas: 1, created: Date.now() });
}

/** Cuenta de una tarjeta de débito: la que confirmó la cartola o, si aún no se sabe, la cuenta corriente Santander. */
function cuentaDebito_(num, cfg) {
  const c = cfg.find(r => r.id === 'debito_' + num);
  if (c && c.value) return c.value;
  const s = cfg.filter(r => /^saldo_cta/.test(r.id)).find(r => { try { const v = JSON.parse(r.value); return /santander/i.test(v.banco || '') && !/vista/i.test(v.tipo || ''); } catch (e) { return false; } });
  return s ? s.id.slice(6) : '';
}

/** Filas por guardar de los avisos de cuentas: omite lo que ya está y marca los traspasos entre cuentas propias. */
function filasCuenta_(avisos, movs, cats, reglas, fijos) {
  if (!avisos.length) return [];
  const cfg = leer_('Config'), ids = new Set(movs.map(x => x.id)), usados = new Set(), filas = [];
  const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
  const min = t => Date.parse(t.date + 'T' + t.time + ':00Z') / 6e4;
  avisos.forEach(t => {
    if (ids.has(t.id)) return;
    ids.add(t.id);
    if (!t.card) t.card = cuentaDebito_(t.av.slice(-4), cfg);
    const igual = x => !usados.has(x.id) && Number(x.amount) === t.amount && (x.tipo === 'ingreso') === (t.tipo === 'ingreso');
    // Ya vino en la cartola o pegado (el banco puede fecharlo hasta unos días después), o se anotó a mano.
    const ya = movs.filter(x => x.date && igual(x) && (
      (x.src === 'cuenta' && !x.av && (x.card === t.card || (/^debito/.test(t.av) && /giro|cajero/i.test(x.merchant || ''))) && dias(x.date, t.date) >= 0 && dias(x.date, t.date) <= 4) ||
      (x.av === 'transf' && x.mid && x.time && x.card === t.card && Math.abs(min(x) - min(t)) <= 15) ||
      (x.src === 'manual' && !x.card && !x.hidden && Math.abs(dias(x.date, t.date)) <= 3)))
      .sort((a, b) => Math.abs(dias(a.date, t.date)) - Math.abs(dias(b.date, t.date)))[0];
    if (ya) { usados.add(ya.id); return; }
    t.cat = t.tipo === 'ingreso' ? '' : adivinarCategoria_(t.merchant, cats, reglas);
    t.fixedId = t.tipo === 'ingreso' ? '' : gastoFijo_(t.merchant, fijos);
    if (t.av === 'transf') {
      // Sale de una cuenta y entra a otra propia por el mismo monto y al mismo tiempo: no es gasto ni ingreso.
      const par = movs.concat(filas).find(x => x.av === 'transf' && x.time && !x.hidden && !usados.has(x.id) && !/^Traspaso/.test(x.note || '') && x.card !== t.card &&
        (x.tipo === 'ingreso') !== (t.tipo === 'ingreso') && Number(x.amount) === t.amount && Math.abs(min(x) - min(t)) <= 3);
      if (par) {
        usados.add(par.id);
        t.ignore = true; t.note = 'Traspaso entre tus cuentas';
        filas.push({ id: par.id, ignore: true, note: t.note });
      }
    }
    filas.push(t);
  });
  return filas;
}

/** Cuerpo de un correo, con sus etiquetas. El servicio avanzado entrega el cuerpo como bytes (o en base64, según la versión). */
function htmlCorreo_(payload) {
  const partes = [];
  (function walk(p) {
    if (!p) return;
    if (/^text\/(html|plain)/i.test(p.mimeType || '') && p.body && p.body.data) partes.push(p);
    (p.parts || []).forEach(walk);
  })(payload);
  const p = partes.find(x => /html/i.test(x.mimeType)) || partes[0];
  if (!p) return '';
  const d = p.body.data, blob = Utilities.newBlob(typeof d === 'string' ? Utilities.base64DecodeWebSafe(d) : d);
  let t = blob.getDataAsString('UTF-8');
  if (t.indexOf('\uFFFD') >= 0) t = blob.getDataAsString('ISO-8859-1');
  return t;
}
const textoCorreo_ = payload => limpiar_(htmlCorreo_(payload));

/** Quita las etiquetas y deja el texto en una sola línea. */
function limpiar_(t) {
  return t.replace(/<!--[\s\S]*?-->|<(script|style|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&#(\d{2,5});/g, (m, n) => String.fromCharCode(Number(n))).replace(/&amp;/gi, '&')
    .replace(/&([aeioun])(?:acute|tilde);/gi, (m, c) => (/tilde/i.test(m) ? { n: 'ñ', N: 'Ñ' } : { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' })[c] || c).replace(/\s+/g, ' ').trim();
}

/** Lee el comprobante que Santander manda por correo en cada transferencia a otra persona: trae el nombre y el comentario. */
function transfDeCorreo_(texto) {
  const f = /realizada el (\d{2})\/(\d{2})\/(\d{4})/i.exec(texto), monto = /Monto transferido\s*\$\s*([\d.]+)/i.exec(texto);
  const corte = texto.search(/Datos de destino/i);
  if (!f || !monto || corte < 0) return null;
  const org = texto.slice(texto.search(/Datos de origen/i), corte), des = texto.slice(corte);
  const cta = /de cuenta\s*:?\s*(\d[\d-]{6,})/i.exec(org), nom = /Nombre\s*:?\s*(.+?)\s*RUT\b/i.exec(des);
  if (!cta || !nom) return null;
  const rut = s => { const m = /RUT\s*:?\s*([\d.]+-[\dkK])/i.exec(s); return m ? m[1].replace(/\./g, '').toUpperCase() : ''; };
  const com = /Comentario\s*:?\s*(.*?)\s*$/i.exec(org);
  return { date: `${f[3]}-${f[2]}-${f[1]}`, amount: Number(monto[1].replace(/\D/g, '')), card: 'cta' + cta[1].replace(/\D/g, '').slice(-4),
    merchant: 'Transferencia a ' + nom[1].slice(0, 80), comentario: com ? com[1].slice(0, 120) : '', propia: !!rut(org) && rut(org) === rut(des) };
}

/** Transferencias enviadas, desde los comprobantes del correo. Si el movimiento ya está (aviso, cartola o pegado), no se repite. */
function filasTransf_(movs, cats, reglas, fijos, q) {
  const mids = new Set(movs.map(m => m.mid).filter(Boolean)), usados = new Set(), filas = [];
  const dias = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);
  const min = t => Date.parse(t.date + 'T' + t.time + ':00Z') / 6e4;
  listarMensajes_('from:mensajeria@santander.cl subject:"Comprobante Transferencia de fondos" ' + q, 200).reverse().forEach(id => {
    if (mids.has(id)) return;
    const msg = correo_(id, 'full');
    const c = transfDeCorreo_(textoCorreo_(msg.payload));
    if (!c || !c.amount) return;
    const t = { id: 'nt' + id, mid: id, src: 'cuenta', av: 'transf', tipo: 'gasto', cuotas: 1, date: c.date, time: Utilities.formatDate(new Date(Number(msg.internalDate)), 'America/Santiago', 'HH:mm'),
      card: c.card, amount: c.amount, merchant: c.merchant, note: c.propia ? 'Traspaso entre tus cuentas' : c.comentario, created: Date.now() };
    if (c.propia) t.ignore = true;
    t.cat = adivinarCategoria_(t.merchant, cats, reglas);
    if (t.cat === 'otros' && c.comentario) t.cat = adivinarCategoria_(c.comentario, cats, []);
    t.fixedId = c.propia ? '' : gastoFijo_(t.merchant + ' ' + c.comentario, fijos);
    const igual = movs.filter(x => x.date && !x.mid && !usados.has(x.id) && Number(x.amount) === t.amount && x.tipo !== 'ingreso');
    // El aviso del teléfono de esta misma transferencia no trae el nombre: se completa.
    const aviso = igual.find(x => x.av === 'transf' && x.time && x.card === t.card && Math.abs(min(x) - min(t)) <= 15);
    if (aviso) {
      usados.add(aviso.id);
      const u = { id: aviso.id, mid: id };
      if (/^Transferencia enviada$/i.test(aviso.merchant || '')) u.merchant = t.merchant;
      if (!aviso.note && t.note) u.note = t.note;
      if (c.propia) u.ignore = true;
      if (!aviso.catManual && (!aviso.cat || aviso.cat === 'otros')) u.cat = t.cat;
      filas.push(u);
      return;
    }
    const ya = igual.filter(x => (x.src === 'cuenta' && x.card === t.card && (!x.av || / ok$/.test(x.av)) && dias(x.date, t.date) >= 0 && dias(x.date, t.date) <= 4) ||
      (x.src === 'manual' && !x.card && !x.hidden && Math.abs(dias(x.date, t.date)) <= 3)).sort((a, b) => Math.abs(dias(a.date, t.date)) - Math.abs(dias(b.date, t.date)))[0];
    if (ya) { usados.add(ya.id); filas.push({ id: ya.id, mid: id }); return; }
    filas.push(t);
  });
  return filas;
}

/** Aviso enviado directo desde el teléfono (MacroDroid). */
function recibirAviso_(clave, texto) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('AVISO_KEY');
  if (!key || clave !== key) return { ok: false, error: 'Clave incorrecta', code: 'key' };
  texto = String(texto).slice(0, 2000);
  if (/Ã/.test(texto)) { try { texto = decodeURIComponent(escape(texto)); } catch (x) { /* ya venía bien */ } }
  try {
    return { ok: true, result: conBloqueo_(() => guardarAvisos_([{ texto: texto, ref: Date.now() }])) };
  } catch (err) {
    // Hoja ocupada: queda en espera y lo guarda la próxima sincronización.
    props.setProperty('AV_' + Utilities.getUuid(), Date.now() + '|' + texto);
    return { ok: true, result: 'en espera' };
  }
}

/** Guarda las compras y movimientos de cuenta nuevos de una lista de avisos { texto, ref: cuándo llegó } y anota el resultado en Config. */
function guardarAvisos_(avisos) {
  const usd = Number(config_('usd')) || 950;
  const compras = [], cuentas = [], bitacora = [];
  avisos.forEach(a => {
    let n = 0;
    const anotado = new Set(); // el mismo texto viene dos veces en cada aviso (corto y completo)
    trozos_(a.texto).forEach(x => {
      const c = compraDeAviso_(x, usd, null, a.ref), m = c ? null : cuentaDeAviso_(x, usd);
      if (!c && !m) return;
      n++; (c ? compras : cuentas).push(c || m);
      const x2 = (c || m).merchant + ' ' + clp_((c || m).amount), k = x2 + (c || m).time + ((c || m).seg || '');
      if (!anotado.has(k)) { anotado.add(k); bitacora.push({ t: a.ref, r: 'ok', x: x2 }); }
    });
    // Lo que no se reconoce queda anotado sin sus números (puede ser una clave o un dato de la cuenta).
    if (!n) bitacora.push({ t: a.ref, r: 'no', x: a.texto.replace(/\s+/g, ' ').trim().replace(/\d/g, '#').slice(0, 140) });
  });
  let res = 'recibido, pero no es un movimiento';
  if (compras.length || cuentas.length) {
    const movs = leer_('Movimientos'), cats = leer_('Categorias'), reglas = leer_('Reglas'), fijos = leer_('Fijos');
    const nuevos = [], cambios = [];
    compras.forEach(t => {
      const ya = yaEsta_(t, movs);
      if (ya) { if (ya.id) cambios.push(ya); return; }
      t.id = 'n' + claveCompra_(t).replace(/[^0-9]/g, '') + (t.seg ? '_' + t.seg : '');
      t.cat = adivinarCategoria_(t.merchant, cats, reglas);
      t.fixedId = gastoFijo_(t.merchant, fijos);
      nuevos.push(t); movs.push(t);
    });
    const filas = filasCuenta_(cuentas, movs, cats, reglas, fijos);
    guardar_('Movimientos', nuevos.concat(cambios, filas));
    res = nuevos.length ? 'compra guardada' : filas.length ? 'movimiento de cuenta guardado' : cuentas.length ? 'el movimiento ya estaba' : 'la compra ya estaba';
  }
  let antes = [];
  try { antes = JSON.parse(config_('avisos') || '[]'); } catch (e) { /* se empieza de nuevo */ }
  guardar_('Config', [{ id: 'ultimoAviso', value: Utilities.formatDate(new Date(), 'America/Santiago', 'dd-MM-yyyy HH:mm') + ' · ' + res },
    { id: 'avisos', value: JSON.stringify(antes.concat(bitacora).slice(-40)) }]);
  return res;
}

/** Guarda los avisos que quedaron en espera porque la hoja estaba ocupada. */
function avisosEnEspera_() {
  const props = PropertiesService.getScriptProperties();
  const ks = props.getKeys().filter(k => k.indexOf('AV_') === 0);
  if (!ks.length) return;
  try {
    guardarAvisos_(ks.map(k => { const v = String(props.getProperty(k) || ''), m = /^(\d{13})\|([\s\S]*)$/.exec(v); return { texto: m ? m[2] : v, ref: m ? Number(m[1]) : Date.now() }; }));
    ks.forEach(k => props.deleteProperty(k));
  } catch (err) { console.error('Avisos en espera: ' + err); } // quedan para la próxima vuelta, sin detener el resto
}

/** Lo que ya se pidió a Gmail en esta misma ejecución, para no pedirlo dos veces. */
const MEMO_ = {};
function correo_(id, format) {
  const k = format + id;
  return MEMO_[k] || (MEMO_[k] = Gmail.Users.Messages.get('me', id, { format: format }));
}

function listarMensajes_(q, max) {
  if (MEMO_['q' + q]) return MEMO_['q' + q].slice();
  const ids = [];
  let token;
  do {
    const r = Gmail.Users.Messages.list('me', { q: q, maxResults: 100, pageToken: token });
    (r.messages || []).forEach(m => ids.push(m.id));
    token = r.nextPageToken;
  } while (token && ids.length < (max || 500));
  MEMO_['q' + q] = ids;
  return ids.slice();
}

/** Trae compras nuevas (IFTTT) y estados de cuenta nuevos desde Gmail. Corre cada 15 minutos. */
function sincronizar() {
  const props = PropertiesService.getScriptProperties(), ahora = Date.now();
  // Si ya hay una revisión en curso, no se empieza otra encima.
  if (ahora - Number(props.getProperty('SYNC_EN') || 0) < 4 * 6e4) return { compras: 0, estados: 0, ocupado: true };
  props.setProperty('SYNC_EN', String(ahora));
  try {
    revisar_(false); // lee el correo sin bloquear la planilla
    return conBloqueo_(() => { avisosEnEspera_(); return revisar_(true); });
  } finally { props.deleteProperty('SYNC_EN'); }
}

/** Revisa el correo y, si "escribir", guarda lo nuevo. Se llama dos veces: la primera deja leídos los correos y la segunda ya casi no demora. */
function revisar_(escribir) {
  const movs = leer_('Movimientos');
  const cats = leer_('Categorias');
  const reglas = leer_('Reglas');
  const fijos = leer_('Fijos');
  const usd = Number(config_('usd')) || 950;

  // 1) Compras notificadas por IFTTT
  const mids = new Set(movs.map(m => m.mid).filter(Boolean));
  const nuevos = [], cuentas = [], cambios = [];
  // Solo los avisos desde la última sincronización (con 3 días de margen): revisar 45 días en cada vuelta agota el cupo de Gmail.
  const props = PropertiesService.getScriptProperties();
  const desde = Math.floor(((Number(config_('lastSync')) || 0) - 3 * 864e5) / 1000);
  const q = desde > 0 ? 'after:' + desde : 'newer_than:45d';
  listarMensajes_('from:action@ifttt.com subject:"Santander CL" ' + q, 600).forEach(id => {
    if (mids.has(id)) return;
    const msg = correo_(id, 'minimal');
    const t = compraDeAviso_(msg.snippet, usd, null, Number(msg.internalDate) || 0);
    if (!t) { const c = cuentaDeAviso_(msg.snippet, usd); if (c) cuentas.push(Object.assign(c, { mid: id })); return; }
    const ya = yaEsta_(t, movs);
    if (ya) { if (ya.id) cambios.push(Object.assign(ya, { mid: id })); return; }
    t.id = 'g' + id;
    t.mid = id;
    t.cat = adivinarCategoria_(t.merchant, cats, reglas);
    t.fixedId = gastoFijo_(t.merchant, fijos);
    nuevos.push(t); movs.push(t);
  });
  nuevos.push.apply(nuevos, filasCuenta_(cuentas, movs, cats, reglas, fijos));
  if (escribir && nuevos.length + cambios.length) guardar_('Movimientos', nuevos.concat(cambios));
  // Transferencias a otras personas: el teléfono casi nunca las avisa, pero siempre llega el comprobante por correo.
  const transf = filasTransf_(movs.concat(nuevos.filter(x => x.date && x.src !== 'ifttt')), cats, reglas, fijos, q);
  if (escribir && transf.length) { guardar_('Movimientos', transf); nuevos.push.apply(nuevos, transf.filter(x => x.date)); }

  // 2) Estados de cuenta (PDF adjuntos de cada banco)
  const estados = leer_('Estados');
  const vistos = new Set(estados.map(e => e.msgId));
  const nuevosEst = [];
  // Correos ya abiertos que no sirven (otro asunto o sin PDF): se anotan para no abrirlos en cada vuelta.
  const descartados = new Set(String(props.getProperty('DESCARTADOS') || '').split(',').filter(Boolean)), nDesc = descartados.size;
  let abiertos = 0; // tope por vuelta: lo que quede se trae en la siguiente sincronización
  BANCOS.forEach((b, nb) => {
    // "reenvio": el mismo correo reenviado a mano desde otra cuenta (llega con otro remitente, se reconoce por el asunto).
    // "asuntoQ": Gmail filtra por asunto antes de abrir cada correo (así no se abren una y otra vez los que no sirven).
    listarMensajes_('{from:' + b.de + (b.reenvio ? ' subject:"' + b.reenvio + '"' : '') + '}' + (b.asuntoQ ? ' subject:(' + b.asuntoQ + ')' : '') + ' has:attachment filename:pdf newer_than:400d', 200).forEach(id => {
      if (vistos.has(id) || descartados.has(nb + id) || abiertos >= 40) return;
      abiertos++;
      const msg = correo_(id, 'full');
      const asunto = ((msg.payload.headers || []).find(h => h.name === 'Subject') || {}).value || '';
      // El mismo remitente manda estados de tarjeta y cartolas: solo se marca visto el que corresponde a esta fuente.
      if (b.asunto && !b.asunto.test(asunto)) { descartados.add(nb + id); return; }
      vistos.add(id);
      const recibido = Utilities.formatDate(new Date(Number(msg.internalDate)), 'America/Santiago', 'yyyy-MM-dd');
      if (!partesPdf_(msg.payload).length) descartados.add(nb + id);
      partesPdf_(msg.payload).forEach((p, i) => {
        nuevosEst.push({
          id: 'e' + id + (i ? '_' + i : ''), msgId: id, filename: p.filename, subject: asunto, banco: b.id,
          fecha: fechaArchivo_(p.filename) || recibido, moneda: /internacional/i.test(asunto) ? 'USD' : 'CLP', tipo: b.tipo || '',
          estado: 'pendiente', updated: Date.now()
        });
      });
    });
  });
  // 3) Boletas de servicios y comprobantes de pago. Si algo falla aquí, el resto de la revisión sigue igual.
  let bol = { filas: [], faltan: 0 };
  try { bol = filasBoletas_(q); if (escribir) bol.guardar(); } catch (err) { console.error('Boletas: ' + err); }
  if (escribir) {
    if (nuevosEst.length) guardar_('Estados', nuevosEst);
    if (descartados.size > nDesc) props.setProperty('DESCARTADOS', [...descartados].slice(-400).join(','));
    setConfig_('lastSync', String(Date.now()));
  }
  return { compras: nuevos.filter(x => x.date).length, estados: nuevosEst.length, boletas: bol.filas.length, faltan: bol.faltan };
}

/* ======================= Boletas y comprobantes ======================= */

/** Empresas conocidas: id, texto que la identifica, nombre y grupo en la sección Consumos. */
const EMPRESAS = [
  ['agua', /AGUAS|ESSBIO|ESVAL/, 'Agua', 'casa'], ['luz', /\bENEL\b|CHILECTRA|\bCGE\b/, 'Luz', 'casa'], ['gas', /METROGAS|LIPIGAS|ABASTIBLE|GASCO/, 'Gas', 'casa'],
  ['comunidad', /GASTO COMUN|COMUNIDAD FELIZ/, 'Gasto común', 'casa'],
  ['vtr', /\bVTR\b/, 'VTR', 'telefonos'], ['claro', /\bCLARO\b/, 'Claro', 'telefonos'], ['wom', /\bWOM\b/, 'WOM', 'telefonos'], ['movistar', /MOVISTAR/, 'Movistar', 'telefonos'], ['entel', /\bENTEL\b/, 'Entel', 'telefonos'],
  ['avo', /VESPUCIO ORIENTE|\bAVO1?\b/, 'Vespucio Oriente', 'autopistas'], ['vsur', /VESPUCIO SUR/, 'Vespucio Sur', 'autopistas'], ['vnorte', /VESPUCIO NORTE/, 'Vespucio Norte', 'autopistas'],
  ['cnorte', /COSTANERA NORTE/, 'Costanera Norte', 'autopistas'], ['maipo', /RUTA DEL MAIPO/, 'Ruta del Maipo', 'autopistas'], ['autopase', /AUTOPASE|AUTOPISTA CENTRAL/, 'Autopase', 'autopistas'], ['rutapass', /RUTAPASS|RUTA ?(78|68|66)\b/, 'RutaPass', 'autopistas']
];
function empresa_(texto) {
  const N = normalizar_(texto), e = EMPRESAS.find(x => x[1].test(N));
  return e ? { empresa: e[0], nombre: e[2], grupo: e[3] } : { empresa: N.toLowerCase().replace(/ /g, '-').slice(0, 40) || 'otra', nombre: String(texto).slice(0, 60), grupo: 'otros' };
}

/**
 * Correos que se leen. "asunto" descarta avisos, recordatorios y publicidad del mismo remitente.
 * "sinMonto": el monto solo viene en el PDF; igual se anota que llegó. "estricto": solo se acepta un monto junto a "total" o "monto".
 */
const BOLETAS = [
  { lee: 'servipag', de: 'contacto@servipag.cl', asunto: /comprobante de pago/i, asuntoQ: 'comprobante' },
  { lee: 'recibo', e: 'GASTO COMUN', de: 'notificaciones@email.comunidadfeliz.com', asunto: /\]\s*Recibo de pago/i, asuntoQ: 'recibo' },
  { lee: 'banco', banco: 'scotiabank', de: 'avisos.info@scotiabank.cl', asunto: /comprobante de pago/i, asuntoQ: '"comprobante de pago"' },
  { lee: 'banco', banco: 'cencosud', de: 'notificaciones@cencosudscotiabank.cl', asunto: /^\s*pago realizado/i, asuntoQ: '"pago realizado"' },
  { lee: 'banco', banco: 'santander', de: 'mensajeria@santander.cl', asunto: /pago deuda nacional|pago.*deuda facturada en d[oó]lares/i, asuntoQ: '"pago deuda nacional" OR "deuda facturada en dolares"' },
  { e: 'GASTO COMUN', de: 'notificaciones@email.comunidadfeliz.com', asunto: /\]\s*Gasto com[uú]n /i, asuntoQ: '"gasto común" -recordatorio', estricto: true },
  { e: 'AGUAS', de: 'aguasandinasadmin_dte@paperless.cl', asunto: /cuenta electr[oó]nica/i, asuntoQ: 'cuenta' },
  { e: 'ENEL', de: 'chile.enel.com', asunto: /^(?!.*(suscri|copia|opini|venc|recuerd)).*(boleta|cuenta)/i, asuntoQ: '{boleta cuenta}', estricto: true, sinMonto: true },
  { e: 'METROGAS', de: 'metrogas', asunto: /^(?!.*(suscri|copia|opini|venc|recuerd|inscri)).*(boleta|cuenta)/i, asuntoQ: '{boleta cuenta}', estricto: true, sinMonto: true },
  { e: 'MOVISTAR', de: 'movilmovistar@emailmovistar.cl', asunto: /boleta est[aá] disponible/i, asuntoQ: 'boleta' },
  { e: 'WOM', de: 'no-reply@wom.cl', asunto: /^boleta/i, asuntoQ: 'boleta' },
  { e: 'VTR', de: 'noreply@emailvtr.cl', asunto: /boleta.*disponible/i, asuntoQ: 'boleta disponible' },
  { e: 'RUTA DEL MAIPO', de: 'facturaelectronica@e.intervialchile.cl', asunto: /factura/i, asuntoQ: 'factura' },
  { e: 'RUTAPASS', de: 'rutapass-prod.dbnetcorp.io', asunto: /cuenta de peaje/i, asuntoQ: 'cuenta' },
  { e: 'AUTOPASE', de: 'tuboleta@acepta.com', asunto: /boleta/i, asuntoQ: 'boleta', texto: /autopase/i },
  { e: 'VESPUCIO NORTE', de: 'intercambio@cl.bill-y.com', asunto: /vespucio norte/i, asuntoQ: '"vespucio norte"' },
  { e: 'VESPUCIO SUR', de: 'comprobantes@info.vespuciosur.cl', asunto: /env[ií]o de boleta/i, asuntoQ: 'boleta', sinMonto: true },
  { e: 'COSTANERA NORTE', de: 'comprobantes@info.cnorte.cl', asunto: /env[ií]o de boleta/i, asuntoQ: 'boleta', sinMonto: true },
  { e: 'COSTANERA NORTE', de: 'aviso@cnorte.cl', asunto: /pr[oó]xima a vencer/i, asuntoQ: 'vencer' }
];
const BOL_VER = '2'; // al agregar empresas se sube, para volver a revisar el historial

const MESES_ = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
/** Primera fecha que aparece después de "clave": 30-12-2026, 30/12/2026, 21-dic-2026, 30 de Diciembre de 2026 o 30 - Noviembre - 2026. */
function fechaTras_(texto, clave) {
  const m = new RegExp('(?:' + clave + ')[^0-9]{0,40}?(\\d{1,2})\\s*(?:[-/]|de)\\s*(\\d{1,2}|[a-zñ]{3,10})\\.?\\s*(?:[-/]|del?)\\s*(20\\d{2})', 'i').exec(texto);
  if (!m) return '';
  const mes = /^\d/.test(m[2]) ? Number(m[2]) : MESES_.indexOf(m[2].slice(0, 3).toLowerCase()) + 1;
  return mes >= 1 && mes <= 12 && Number(m[1]) <= 31 ? `${m[3]}-${pad_(mes)}-${pad_(Number(m[1]))}` : '';
}
const monto_ = v => Number(String(v || '').replace(/,\d{1,2}$/, '').replace(/\D/g, '')) || 0;

/** Monto y vencimiento de una boleta, desde el texto del correo. */
function leerBoleta_(texto, estricto) {
  const m = /(?:total|monto) a pagar\s*:?\s*\$*\s*(\d[\d.]*)/i.exec(texto) || /total\s*:?\s*\$+\s*(\d[\d.]*)/i.exec(texto) || (estricto ? null : /\$+\s*(\d[\d.]*)/.exec(texto));
  return { monto: m ? monto_(m[1]) : 0, hay: !!m, vence: fechaTras_(texto, 'vencimiento|vence(?: el)?|antes del|pagar hasta(?: el)?') };
}

/** Detalle de un comprobante de Servipag: una fila por cuenta pagada. No se guarda el identificador (suele ser el RUT o un teléfono). */
function leerServipag_(html) {
  const corte = html.search(/Detalle de pago/i);
  if (corte < 0) return [];
  const f = /(\d{2})\/(\d{2})\/(20\d{2})/.exec(limpiar_(html.slice(0, corte)));
  if (!f) return [];
  const filas = [];
  html.slice(corte).split(/<tr\b/i).forEach(tr => {
    const c = (tr.match(/<td\b[^>]*>[\s\S]*?<\/td>/gi) || []).map(limpiar_);
    if (c.length < 5 || !/^\$/.test(c[3]) || !monto_(c[3])) return;
    filas.push(Object.assign(empresa_(c[0]), { alias: c[1].replace(/\d{6,}[-\dkK]*/g, '').trim().slice(0, 40), monto: monto_(c[3]), fecha: `${f[3]}-${f[2]}-${f[1]}` }));
  });
  return filas;
}

/**
 * Comprobante de un banco por pagar el dividendo o una tarjeta. Tipo "comprobante": solo marca el pago en la lista,
 * no es una boleta ni suma al gasto. De la tarjeta se guardan los últimos 4 dígitos; del crédito, nada que lo identifique.
 */
function leerComprobante_(texto, banco) {
  const fecha = fechaTras_(texto, 'con fecha|pago realizado el'), base = { tipo: 'comprobante', via: banco, grupo: '', fecha: fecha };
  if (!fecha) return null;
  const m = /(?:total pagado|monto del pago)[\s:*]*\$?\s*(\d[\d.]*)/i.exec(texto) || /terminada en\s*\d{4}\s*de\s*\$\s*(\d[\d.]*)/i.exec(texto);
  const usd = /monto pagado[^\d$]{0,30}USD\s*(\d[\d.]*(?:,\d{1,2})?)/i.exec(texto);
  const monto = usd ? Number(usd[1].replace(/\./g, '').replace(',', '.')) : m ? monto_(m[1]) : 0;
  if (!monto) return null;
  if (/cuota dividendo|cr[eé]dito hipotecario/i.test(texto)) return Object.assign(base, { empresa: 'dividendo', nombre: 'Dividendo', alias: '', monto: monto });
  const t = /terminada en\s*(\d{4})\b/i.exec(texto) || /tarjeta[^*]{0,80}\*[*\s]*(\d{4})\b/i.exec(texto);
  return t ? Object.assign(base, { empresa: usd ? 'tarjeta-usd' : 'tarjeta', nombre: 'Tarjeta' + (usd ? ' (dólares)' : ''), alias: t[1], monto: monto }) : null;
}/** Boletas y pagos nuevos del correo. La primera vez trae el historial por partes (hasta 60 correos por vuelta). */
function filasBoletas_(q) {
  const props = PropertiesService.getScriptProperties(), todo = props.getProperty('BOL_HIST') !== BOL_VER;
  const ya = leer_('Boletas'), mids = new Set(ya.map(b => b.mid)), vistos = new Set(String(props.getProperty('BOL_VISTOS') || '').split(',').filter(Boolean));
  const clave = b => [b.empresa, b.alias || '', b.monto, b.vence || b.fecha].join('|'), claves = new Set(ya.filter(b => b.tipo === 'boleta').map(clave));
  const filas = [], nVistos = vistos.size;
  let abiertos = 0, faltan = 0;
  BOLETAS.forEach(s => {
    const desde = todo ? (s.lee ? 'after:2025/01/01' : 'newer_than:400d') : q;
    listarMensajes_('from:' + s.de + ' subject:(' + s.asuntoQ + ') ' + desde, 500).forEach(id => {
      if (mids.has(id) || vistos.has(id)) return;
      if (abiertos >= 60) { faltan++; return; }
      abiertos++;
      const msg = correo_(id, 'full'), html = htmlCorreo_(msg.payload), texto = limpiar_(html);
      const asunto = ((msg.payload.headers || []).find(h => /^subject$/i.test(h.name)) || {}).value || '';
      const fecha = Utilities.formatDate(new Date(Number(msg.internalDate)), 'America/Santiago', 'yyyy-MM-dd');
      const alias = s.e === 'GASTO COMUN' ? ((/\[([^\]]+)\]/.exec(asunto) || [])[1] || '').slice(0, 40) : '';
      const nuevas = [];
      if (!s.asunto.test(asunto) || (s.texto && !s.texto.test(texto))) { /* otro correo del mismo remitente */ }
      else if (s.lee === 'servipag') leerServipag_(html).forEach((p, i) => nuevas.push(Object.assign(p, { id: 'p' + id + '_' + i, tipo: 'pago', via: 'servipag' })));
      else if (s.lee === 'banco') { const c = leerComprobante_(texto, s.banco); if (c) nuevas.push(Object.assign(c, { id: 'p' + id })); }
      else if (s.lee === 'recibo') {
        const m = /Monto\s*:?\s*\$\s*(\d[\d.]*)/i.exec(texto) || /Total pagado\s*:?\s*\$\s*(\d[\d.]*)/i.exec(texto);
        if (m) nuevas.push(Object.assign(empresa_(s.e), { id: 'p' + id, tipo: 'pago', alias: alias, monto: monto_(m[1]), fecha: fechaTras_(texto, 'Fecha de pago') || fecha }));
      } else {
        const b = leerBoleta_(texto, s.estricto), fila = Object.assign(empresa_(s.e), { id: 'b' + id, tipo: 'boleta', alias: alias, monto: b.monto, fecha: fecha, vence: b.vence });
        // Sin monto en el texto se anota solo si trae el PDF; con total $0 no hay nada que pagar.
        if ((b.monto || (!b.hay && s.sinMonto && partesPdf_(msg.payload).length)) && !claves.has(clave(fila))) { claves.add(clave(fila)); nuevas.push(fila); }
      }
      if (!nuevas.length) vistos.add(id);
      nuevas.forEach(b => filas.push(Object.assign(b, { mid: id, created: Date.now() })));
    });
  });
  return { filas: filas, faltan: faltan, guardar: () => {
    if (filas.length) guardar_('Boletas', filas);
    if (vistos.size > nVistos) props.setProperty('BOL_VISTOS', [...vistos].slice(-400).join(','));
    if (todo && !faltan) props.setProperty('BOL_HIST', BOL_VER);
  } };
}

/** Bancos cuyos estados de cuenta llegan por correo con el PDF adjunto. */
const BANCOS = [
  { id: 'santander', de: 'mensajeria@santander.cl', asuntoQ: 'tarjeta OR tarjetas OR "estado de cuenta"', asunto: /tarjeta|estado de cuenta/i },
  { id: 'cencosud', de: 'notificaciones@cencosudscotiabank.cl' },
  { id: 'scotiabank', de: 'scotiabank@eeccdigital.cl', reenvio: 'Estado de cuenta tarjeta de crédito Visa Scotiabank', asunto: /Visa Scotiabank|estado de cuenta/i },
  { id: 'cmr', de: 'EstadodeCuenta@cmr.cl' },
  // Cartolas mensuales de cuenta corriente y cuenta vista (Cuentamática) (no son de tarjeta: no definen ciclos).
  { id: 'santander', tipo: 'cuenta', de: 'mensajeria@santander.cl', asuntoQ: '"cuenta corriente" OR "cartola mensual de cuentas" OR cuentamatica OR cuentamática', asunto: /^Cuenta Corriente|^Cartola Mensual de Cuentas|^Cuentam[aá]tica/i },
  { id: 'scotiabank', tipo: 'cuenta', de: 'cartolas.info@scotiabank.cl', reenvio: 'Cartola Scotiabank', asunto: /^(\w{2,3}:\s*)*Cartola Scotiabank/i }
];

/** Fecha del estado de cuenta según el nombre del archivo: ..._20261124.pdf (Santander) o ..._21102026.pdf (Scotiabank). */
function fechaArchivo_(nombre) {
  let f = /_(20\d{2})(\d{2})(\d{2})\.pdf$/i.exec(nombre);
  if (f) return `${f[1]}-${f[2]}-${f[3]}`;
  f = /_(\d{2})(\d{2})(20\d{2})\.pdf$/i.exec(nombre);
  if (f) return `${f[3]}-${f[2]}-${f[1]}`;
  return '';
}

function partesPdf_(payload) {
  const out = [];
  (function walk(p) {
    if (!p) return;
    if (p.filename && /\.pdf$/i.test(p.filename) && p.body && p.body.attachmentId) out.push(p);
    (p.parts || []).forEach(walk);
  })(payload);
  return out;
}

/** Devuelve el PDF de un estado de cuenta en base64 (se abre y lee en el teléfono). */
function pdfEstado_(id) {
  const e = leer_('Estados').find(x => x.id === id);
  if (!e || !e.msgId) throw new Error('Estado de cuenta no encontrado');
  const msg = Gmail.Users.Messages.get('me', e.msgId, { format: 'full' });
  const p = partesPdf_(msg.payload).find(x => x.filename === e.filename) || partesPdf_(msg.payload)[0];
  if (!p) throw new Error('El correo ya no tiene el PDF');
  const att = Gmail.Users.Messages.Attachments.get('me', e.msgId, p.body.attachmentId);
  // El servicio avanzado de Gmail entrega los bytes del adjunto (no texto): se pasan a base64 normal.
  const d = att.data;
  return typeof d === 'string' ? d.replace(/-/g, '+').replace(/_/g, '/') : Utilities.base64Encode(d);
}

/* ======================= Ciclos y alertas ======================= */

const pad_ = n => String(n).padStart(2, '0');
const mesIdx_ = s => { const p = String(s).split('-').map(Number); return p[0] * 12 + p[1] - 1; };
const diasMes_ = (y, m) => new Date(y, m, 0).getDate();

function ciclos_(estados) {
  const conocidos = new Map();
  estados.filter(e => (!e.banco || e.banco === 'santander') && e.moneda !== 'USD' && e.tipo !== 'cuenta').sort((a, b) => String(a.hasta || '').localeCompare(String(b.hasta || '')))
    .forEach(e => [e.desde, e.hasta, e.proxHasta].forEach(d => { if (d) conocidos.set(mesIdx_(d), d); }));
  const ult = [...conocidos.values()].sort().pop();
  const dia = ult ? Number(ult.slice(8, 10)) : (Number(config_('closeDay')) || 24);
  const cierre = i => conocidos.get(i) || (() => { const y = Math.floor(i / 12), m = i % 12 + 1; return `${y}-${pad_(m)}-${pad_(Math.min(dia, diasMes_(y, m)))}`; })();
  const cicloDe = d => { let i = mesIdx_(d); if (d >= cierre(i)) i++; else if (d < cierre(i - 1)) i--; return i; };
  return { cierre, cicloDe };
}

function cargo_(t, i, C) {
  if (t.ignore || t.hidden || t.tipo === 'ingreso') return 0;
  const n = Math.max(1, Number(t.cuotas) || 1);
  const base = t.cyc ? mesIdx_(t.cyc) : C.cicloDe(t.date);
  if (n === 1) return base === i ? Number(t.amount) || 0 : 0;
  const ini = t.ini ? mesIdx_(t.ini) : base + (Number(t.defer) || 0);
  const k = i - ini;
  return k >= 0 && k < n ? (Number(t.cuotaVal) || Number(t.amount) / n) : 0;
}

/** Revisa el ciclo actual y avisa por correo al pasar el 80% y el 100% de cada límite. Corre a diario. */
function alertas() {
  const d = cargarTodo_();
  const C = ciclos_(d.Estados);
  const hoy = Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd');
  const i = C.cicloDe(hoy);
  const gasto = {};
  let total = 0;
  d.Movimientos.forEach(t => { const v = cargo_(t, i, C); if (v) { gasto[t.cat] = (gasto[t.cat] || 0) + v; total += v; } });
  // Los pagos compensados se descuentan igual que en la app, para no avisar de un exceso que no existe.
  let comp = [];
  try { comp = JSON.parse(config_('compensa') || '[]') || []; } catch (e) { /* sin compensaciones */ }
  const tiene = (m, k) => { const N = ' ' + normalizar_(m) + ' ', W = normalizar_(k).split(' ').filter(Boolean); return W.length > 0 && W.every(w => N.indexOf(' ' + w + ' ') >= 0); };
  comp.filter(p => p && (p.g || p.c) && p.i).forEach(p => {
    const inc = d.Movimientos.filter(t => t.tipo === 'ingreso' && !t.ignore && !t.hidden && t.date && (t.cyc ? mesIdx_(t.cyc) : C.cicloDe(t.date)) === i && tiene(t.merchant, p.i)).reduce((a, t) => a + (Number(t.amount) || 0), 0);
    if (p.c) { gasto[p.c] = (gasto[p.c] || 0) - inc; total -= inc; return; }
    let r = inc;
    d.Movimientos.forEach(t => { const v = r > 0 && tiene(t.merchant, p.g) ? Math.min(r, cargo_(t, i, C)) : 0; if (v > 0) { gasto[t.cat] -= v; total -= v; r -= v; } });
  });
  const enviados = JSON.parse(config_('alertasEnviadas') || '{}');
  const avisos = [];
  // Lo que se movió de una categoría a otra en este ciclo (botón "Mover disponible" de la app).
  const conLim = id => d.Categorias.some(c => c.id === id && Number(c.limit) > 0);
  let mov = [];
  try { mov = JSON.parse(config_('mover_' + Math.floor(i / 12) + '-' + pad_(i % 12 + 1)) || '[]').filter(x => conLim(x.a) && conLim(x.b) && Number(x.m) > 0); } catch (e) { /* nada movido */ }
  d.Categorias.forEach(c => {
    if (!(Number(c.limit) > 0)) return;
    const lim = mov.reduce((s, x) => s + (x.b === c.id ? Number(x.m) : 0) - (x.a === c.id ? Number(x.m) : 0), Number(c.limit));
    const v = gasto[c.id] || 0, p = v > 0 ? v / Math.max(1, lim) : 0;
    const nivel = p > 1 ? 100 : p >= 0.8 ? 80 : 0;
    const k = i + '|' + c.id;
    if (nivel && (enviados[k] || 0) < nivel) {
      enviados[k] = nivel;
      avisos.push(nivel === 100
        ? `⚠️ ${c.name}: te pasaste por ${clp_(v - lim)} (${clp_(v)} de ${clp_(lim)})`
        : `${c.name}: llevas el ${Math.round(p * 100)}% (quedan ${clp_(lim - v)} de ${clp_(lim)})`);
    }
  });
  if (!avisos.length) return;
  const presupuesto = d.Categorias.reduce((a, c) => a + (Number(c.limit) || 0), 0);
  const cierre = C.cierre(i);
  const cuerpo = avisos.join('\n') + `\n\nTotal del ciclo: ${clp_(total)}` + (presupuesto ? ` de ${clp_(presupuesto)}` : '') +
    `\nEl ciclo cierra el ${cierre.split('-').reverse().join('-')}.\n\nAbre la app para ver el detalle.`;
  const para = String(config_('alertEmails') || Session.getEffectiveUser().getEmail());
  MailApp.sendEmail(para, 'Gastos TC: alerta de presupuesto', cuerpo);
  setConfig_('alertasEnviadas', JSON.stringify(enviados));
}

function clp_(n) {
  return (n < 0 ? '-$' : '$') + Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
