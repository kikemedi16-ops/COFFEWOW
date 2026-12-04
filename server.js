'use strict';
/*
 * Coffee WOW · Registro de socios
 * Servidor sin dependencias (Node 20+). Sirve el formulario, guarda cada registro
 * en data/registros.jsonl (una línea JSON por registro) y cada certificación en
 * data/certificaciones/. El panel de administración se abre con contraseña
 * (hash PBKDF2 en la variable ADMIN_PASSWORD_HASH).
 */
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
loadEnv(path.join(ROOT, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const CERT_DIR = path.join(DATA_DIR, 'certificaciones');
const DB_FILE = path.join(DATA_DIR, 'registros.jsonl');
const PW_HASH = (process.env.ADMIN_PASSWORD_HASH || '').trim();
const COOKIE_SECURE = process.env.COOKIE_SECURE === 'true';
const TRUST_PROXY = process.env.TRUST_PROXY === 'true';
const SESSION_MS = (Number(process.env.SESSION_HOURS) || 8) * 3600 * 1000;
const MAX_BODY = 16 * 1024 * 1024;   // JSON con la certificación en base64
const MAX_CERT = 10 * 1024 * 1024;   // 10 MB
const COOKIE = 'wow_admin';

const INDEX_FILE = path.join(ROOT, 'public', 'index.html');
let INDEX = fs.readFileSync(INDEX_FILE);
if (process.env.NODE_ENV !== 'production') fs.watchFile(INDEX_FILE, { interval: 1000 }, () => { try { INDEX = fs.readFileSync(INDEX_FILE); } catch {} });

// pdf.js (Mozilla, Apache-2.0): solo lo carga el panel para convertir certificaciones PDF en imagen.
// Lista cerrada de archivos, precargados en memoria.
const VENDOR = {};
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  try { VENDOR['/vendor/pdfjs/' + f] = fs.readFileSync(path.join(ROOT, 'public', 'vendor', 'pdfjs', f)); }
  catch { console.warn(`[aviso] Falta public/vendor/pdfjs/${f}: el PDF de la ficha no incluirá certificaciones PDF como imagen.`); }
}

fs.mkdirSync(CERT_DIR, { recursive: true });
if (!/^pbkdf2_sha256:\d+:[0-9a-f]+:[0-9a-f]+$/.test(PW_HASH)) {
  console.warn('[aviso] ADMIN_PASSWORD_HASH no está definido o no es válido: el acceso de administración queda deshabilitado.');
}

/* ---------- utilidades ---------- */
function loadEnv(file) {
  let txt; try { txt = fs.readFileSync(file, 'utf8'); } catch { return; }
  for (const line of txt.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
}

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join('; '),
};

function send(res, status, body, headers = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  const type = headers['Content-Type'] || (Buffer.isBuffer(body) || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8');
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': type, 'Content-Length': buf.length, ...headers });
  res.end(res.req.method === 'HEAD' ? undefined : buf);
}
const json = (res, status, obj, headers = {}) => send(res, status, obj, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });

function clientIp(req) {
  if (TRUST_PROXY) {
    const xf = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xf) return xf;
  }
  return req.socket.remoteAddress || '?';
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('demasiado grande'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req) {
  const raw = await readBody(req);
  let v; try { v = JSON.parse(raw.toString('utf8')); } catch { v = null; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Object.assign(new Error('JSON inválido'), { status: 400 });
  return v;
}

function parseCookies(req) {
  const out = {};
  for (const p of String(req.headers.cookie || '').split(';')) {
    const i = p.indexOf('='); if (i < 0) continue;
    out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}

/* Límite de intentos por IP (en memoria) */
function limiter(max, windowMs) {
  const hits = new Map();
  return {
    blocked(ip) { const now = Date.now(); const a = (hits.get(ip) || []).filter(t => now - t < windowMs); hits.set(ip, a); return a.length >= max; },
    hit(ip) { const a = hits.get(ip) || []; a.push(Date.now()); hits.set(ip, a); },
    reset(ip) { hits.delete(ip); },
  };
}
const loginFails = limiter(5, 15 * 60 * 1000);   // 5 intentos fallidos cada 15 min
const submits = limiter(20, 60 * 60 * 1000);     // 20 registros por hora por IP

/* ---------- contraseña y sesiones ---------- */
function verifyPassword(pw) {
  const parts = PW_HASH.split(':');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return Promise.resolve(false);
  const [, iter, salt, hash] = parts;
  const want = Buffer.from(hash, 'hex');
  return new Promise(resolve => {
    crypto.pbkdf2(String(pw ?? ''), Buffer.from(salt, 'hex'), Number(iter), want.length, 'sha256', (err, key) => {
      resolve(!err && key.length === want.length && crypto.timingSafeEqual(key, want));
    });
  });
}

const sessions = new Map(); // token -> vencimiento
function newSession() {
  const token = crypto.randomBytes(32).toString('base64url');
  sessions.set(token, Date.now() + SESSION_MS);
  return token;
}
function isAdmin(req) {
  const t = parseCookies(req)[COOKIE];
  if (!t) return false;
  const exp = sessions.get(t);
  if (!exp || exp < Date.now()) { sessions.delete(t); return false; }
  return true;
}
function sessionCookie(token, maxAgeSec) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSec}${COOKIE_SECURE ? '; Secure' : ''}`;
}
setInterval(() => { const now = Date.now(); for (const [t, e] of sessions) if (e < now) sessions.delete(t); }, 60 * 60 * 1000).unref();

/* ---------- validación del registro ---------- */
const OPC = {
  tipoDoc: ['Cédula de ciudadanía', 'Cédula de extranjería', 'Pasaporte', 'NIT (persona jurídica)'],
  banco: ['Bancolombia', 'Banco de Bogotá', 'Davivienda', 'BBVA Colombia', 'Banco de Occidente', 'Banco Popular', 'Banco AV Villas', 'Banco Caja Social', 'Scotiabank Colpatria', 'Banco Agrario', 'Itaú', 'Banco Falabella', 'Nu Colombia', 'Lulo Bank', 'Nequi', 'Daviplata', 'Otro'],
  tipoCuenta: ['Ahorros', 'Corriente', 'Depósito electrónico'],
  tipoSocio: ['Miembro WOW', 'Pionero', 'Fundador VIP', 'Aliado WOW'],
};
const CAMPOS = ['nombre', 'tipoDoc', 'numDoc', 'nacimiento', 'celular', 'correo', 'ciudad', 'direccion', 'titular', 'docTitular', 'banco', 'tipoCuenta', 'cuenta', 'tipoSocio', 'fechaVinc', 'asesor', 'obs'];
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function detectFile(buf) {
  if (buf.length >= 4 && buf.subarray(0, 4).toString('latin1') === '%PDF') return { ext: 'pdf', type: 'application/pdf' };
  if (buf.length >= 8 && buf[0] === 0x89 && buf.subarray(1, 4).toString('latin1') === 'PNG') return { ext: 'png', type: 'image/png' };
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', type: 'image/jpeg' };
  return null;
}

function validar(b) {
  const s = k => (typeof b[k] === 'string' || typeof b[k] === 'number' ? String(b[k]) : '').trim();
  const d = {};
  for (const k of CAMPOS) d[k] = s(k).slice(0, k === 'obs' ? 1200 : 200);
  d.cuenta = d.cuenta.replace(/[\s-]/g, '');
  d.unidades = Number.parseInt(s('unidades'), 10);
  const e = [];
  if (d.nombre.length < 5) e.push('nombre');
  if (!OPC.tipoDoc.includes(d.tipoDoc)) e.push('tipoDoc');
  if (!/^[0-9A-Za-z.\-]{5,15}$/.test(d.numDoc)) e.push('numDoc');
  if (!FECHA.test(d.nacimiento)) e.push('nacimiento');
  if (d.celular.replace(/\D/g, '').length < 10) e.push('celular');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.correo)) e.push('correo');
  if (!d.ciudad) e.push('ciudad');
  if (!d.direccion) e.push('direccion');
  if (d.titular.length < 5) e.push('titular');
  if (d.docTitular.length < 5) e.push('docTitular');
  if (!OPC.banco.includes(d.banco)) e.push('banco');
  if (!OPC.tipoCuenta.includes(d.tipoCuenta)) e.push('tipoCuenta');
  if (!/^\d{6,20}$/.test(d.cuenta)) e.push('cuenta');
  if (!OPC.tipoSocio.includes(d.tipoSocio)) e.push('tipoSocio');
  if (!(d.unidades >= 1 && d.unidades <= 5)) e.push('unidades');
  if (!FECHA.test(d.fechaVinc)) e.push('fechaVinc');

  const c = b.cert && typeof b.cert === 'object' ? b.cert : {};
  const buf = Buffer.from(typeof c.data === 'string' ? c.data : '', 'base64');
  const file = detectFile(buf);
  const certNombre = (typeof c.nombre === 'string' ? c.nombre : '').replace(/[\\/\x00-\x1f]/g, '_').slice(0, 150);
  // Solo PDF, PNG, JPG o JPEG: la extensión del nombre debe coincidir con el contenido real del archivo.
  const EXT = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
  const ext = (certNombre.match(/\.([A-Za-z0-9]+)$/) || [])[1]?.toLowerCase();
  if (!buf.length || buf.length > MAX_CERT || !file || !ext || EXT[ext] !== file.type) e.push('cert');
  return { d, e, buf, file, certNombre };
}

/* ---------- almacenamiento ---------- */
// Cola de escritura: altas y eliminaciones se ejecutan una a la vez para no pisarse.
let colaEscritura = Promise.resolve();
function enCola(fn) {
  const p = colaEscritura.then(fn, fn);
  colaEscritura = p.catch(() => {});
  return p;
}

// Elimina un registro de registros.jsonl (reescritura atómica: archivo temporal + rename)
// y borra su certificación. Devuelve el registro eliminado o null si no existe.
function eliminarRegistro(id) {
  return enCola(async () => {
    let txt; try { txt = await fsp.readFile(DB_FILE, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return null; throw err; }
    let borrado = null;
    const quedan = txt.split('\n').filter(line => {
      if (!line.trim()) return false;
      try { const r = JSON.parse(line); if (r.id === id && !borrado) { borrado = r; return false; } } catch {}
      return true;
    });
    if (!borrado) return null;
    const tmp = DB_FILE + '.tmp';
    await fsp.writeFile(tmp, quedan.length ? quedan.join('\n') + '\n' : '', { mode: 0o600 });
    await fsp.rename(tmp, DB_FILE);
    if (borrado.certArchivo) await fsp.unlink(path.join(CERT_DIR, path.basename(borrado.certArchivo))).catch(() => {});
    return borrado;
  });
}

async function leerRegistros() {
  let txt; try { txt = await fsp.readFile(DB_FILE, 'utf8'); } catch (err) { if (err.code === 'ENOENT') return []; throw err; }
  const out = [];
  for (const line of txt.split('\n')) { if (!line.trim()) continue; try { out.push(JSON.parse(line)); } catch {} }
  return out;
}

/* ---------- rutas ---------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://local');
  const p = url.pathname;
  const m = req.method;

  if ((m === 'GET' || m === 'HEAD') && (p === '/' || p === '/index.html')) {
    return send(res, 200, INDEX, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
  }
  if ((m === 'GET' || m === 'HEAD') && VENDOR[p]) {
    return send(res, 200, VENDOR[p], { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
  }
  if (p === '/favicon.ico') { res.writeHead(204, SECURITY_HEADERS); return res.end(); }
  if (p === '/robots.txt') return send(res, 200, 'User-agent: *\nDisallow: /api/\n');
  if (p === '/api/salud') return json(res, 200, { ok: true });

  if (p === '/api/registro' && m === 'POST') {
    const ip = clientIp(req);
    if (submits.blocked(ip)) return json(res, 429, { error: 'Demasiados envíos. Intenta más tarde.' });
    const b = await readJson(req);
    if (b.website) return json(res, 200, { ok: true }); // trampa para bots: se descarta en silencio
    const { d, e, buf, file, certNombre } = validar(b);
    if (e.length) return json(res, 422, { error: 'Datos incompletos o inválidos.', campos: e });
    submits.hit(ip);
    const ts = Date.now();
    const id = `${ts}-${crypto.randomBytes(4).toString('hex')}`;
    const certArchivo = `${id}.${file.ext}`;
    await fsp.writeFile(path.join(CERT_DIR, certArchivo), buf, { mode: 0o600 });
    const reg = {
      id, ts,
      creado: new Date(ts).toLocaleString('es-CO', { timeZone: 'America/Bogota' }),
      ...d,
      certNombre, certArchivo, certTipo: file.type,
    };
    await enCola(() => fsp.appendFile(DB_FILE, JSON.stringify(reg) + '\n', { mode: 0o600 }));
    console.log(`[registro] ${id} · ${d.tipoSocio} · ${d.unidades} unidad(es)`);
    return json(res, 201, { ok: true, id });
  }

  if (p === '/api/admin/login' && m === 'POST') {
    const ip = clientIp(req);
    if (loginFails.blocked(ip)) return json(res, 429, { error: 'Demasiados intentos. Espera 15 minutos.' });
    const b = await readJson(req);
    if (!(await verifyPassword(b.password))) { loginFails.hit(ip); return json(res, 401, { error: 'Contraseña incorrecta.' }); }
    loginFails.reset(ip);
    return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(newSession(), Math.floor(SESSION_MS / 1000)) });
  }

  if (p === '/api/admin/logout' && m === 'POST') {
    const t = parseCookies(req)[COOKIE]; if (t) sessions.delete(t);
    return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0) });
  }

  if (p.startsWith('/api/admin/')) {
    if (!isAdmin(req)) return json(res, 401, { error: 'No autorizado.' });

    if (p === '/api/admin/registros' && m === 'GET') return json(res, 200, await leerRegistros());

    const dm = p.match(/^\/api\/admin\/registros\/([0-9]+-[0-9a-f]+)$/);
    if (dm && m === 'DELETE') {
      const r = await eliminarRegistro(dm[1]);
      if (!r) return json(res, 404, { error: 'El registro no existe o ya fue eliminado.' });
      console.log(`[eliminado] ${r.id} · ${r.tipoSocio} · eliminado desde el panel (IP ${clientIp(req)})`);
      return json(res, 200, { ok: true, id: r.id });
    }

    const cm = p.match(/^\/api\/admin\/cert\/([0-9]+-[0-9a-f]+)$/);
    if (cm && (m === 'GET' || m === 'HEAD')) {
      const reg = (await leerRegistros()).find(r => r.id === cm[1]);
      if (!reg || !reg.certArchivo) return json(res, 404, { error: 'No encontrado.' });
      const file = path.join(CERT_DIR, path.basename(reg.certArchivo));
      let buf; try { buf = await fsp.readFile(file); } catch { return json(res, 404, { error: 'Archivo no encontrado.' }); }
      return send(res, 200, buf, {
        'Content-Type': reg.certTipo || 'application/octet-stream',
        'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(reg.certNombre || reg.certArchivo)}`,
        'Cache-Control': 'private, no-store',
      });
    }
  }

  if (p.startsWith('/api/')) return json(res, 404, { error: 'No encontrado.' });
  return send(res, 404, 'No encontrado');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(err => {
    const status = err.status || 500;
    if (status === 500) console.error('[error]', err);
    if (!res.headersSent) json(res, status, { error: status === 413 ? 'El archivo es demasiado grande.' : 'Error del servidor.' });
    else res.end();
  });
});
server.requestTimeout = 120000;
server.listen(PORT, () => console.log(`Coffee WOW · registro escuchando en el puerto ${PORT} · datos en ${DATA_DIR}`));

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => server.close(() => process.exit(0)));
