// Calendario de Adviento — servidor sin dependencias.
// La fecha se comprueba AQUÍ (hora de Madrid), no en el navegador:
// cambiar la hora del móvil o mirar el código de la página no desvela nada.

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_FILE = path.join(__dirname, 'regalos.json');
// Clave para probar el calendario con todas las casillas abiertas: /?preview=CLAVE
const PREVIEW_KEY = process.env.PREVIEW_KEY || '';
// Mientras se prepara el contenido: DESBLOQUEAR_TODO=1 abre todas las casillas para cualquiera.
// Quitar la variable (o ponerla a 0) en Render para activar el bloqueo por fecha.
const DESBLOQUEAR_TODO = process.env.DESBLOQUEAR_TODO === '1';
// Opcional: todo abierto solo HASTA este momento; después el bloqueo por fecha se activa solo.
// Ej.: DESBLOQUEAR_HASTA=2026-12-01T00:00:00+01:00
const DESBLOQUEAR_HASTA = Date.parse(process.env.DESBLOQUEAR_HASTA || '') || 0;
const todoDesbloqueado = () => DESBLOQUEAR_TODO || Date.now() < DESBLOQUEAR_HASTA;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

function cargarDatos() {
  // Se relee en cada petición: editar regalos.json + redeploy basta.
  return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
}

// "orden" es una lista de 24 nombres (día 1 = primera posición) que apuntan a "regalos".
function regaloDelDia(datos, dia) {
  const id = (datos.orden || [])[dia - 1];
  return (id && datos.regalos && datos.regalos[id]) || {};
}

function comprobarDatos() {
  const datos = cargarDatos();
  const orden = datos.orden || [];
  const ids = Object.keys(datos.regalos || {});
  const avisos = [];
  if (orden.length !== 24) avisos.push(`"orden" tiene ${orden.length} regalos (deberían ser 24)`);
  orden.forEach((id, i) => { if (!datos.regalos[id]) avisos.push(`Día ${i + 1}: "${id}" no existe en "regalos"`); });
  orden.filter((id, i) => orden.indexOf(id) !== i).forEach((id) => avisos.push(`"${id}" está repetido`));
  ids.filter((id) => !orden.includes(id)).forEach((id) => avisos.push(`"${id}" no está en ningún día`));
  avisos.forEach((a) => console.warn('⚠️  regalos.json: ' + a));
  return avisos;
}

// Diciembre en Madrid es UTC+1 (sin cambio de hora), así que la casilla N
// se abre a las 00:00 del N de diciembre = 23:00 UTC del día anterior.
function aperturaDia(anio, dia) {
  return Date.UTC(anio, 11, dia, 0, 0, 0) - 60 * 60 * 1000;
}

function estadoCalendario(query) {
  const datos = cargarDatos();
  const anio = Number(datos.anio) || new Date().getUTCFullYear();
  const preview = todoDesbloqueado() || (PREVIEW_KEY && query.get('preview') === PREVIEW_KEY);

  let ahora = Date.now();
  if (preview && query.get('dia')) {
    // Simula estar a las 12:00 de ese día de diciembre.
    const d = Math.min(24, Math.max(1, parseInt(query.get('dia'), 10) || 1));
    ahora = aperturaDia(anio, d) + 12 * 3600 * 1000;
  } else if (preview) {
    ahora = aperturaDia(anio, 25);
  }

  const dias = [];
  let siguienteApertura = null;
  for (let dia = 1; dia <= 24; dia++) {
    const abre = aperturaDia(anio, dia);
    const desbloqueado = ahora >= abre;
    const regalo = regaloDelDia(datos, dia);
    const item = { dia, desbloqueado, abre };
    if (desbloqueado) {
      item.emoji = regalo.emoji || '🎁';
      item.titulo = regalo.titulo || `Regalo nº ${dia}`;
      item.frase = regalo.frase || '';
    } else if (siguienteApertura === null) {
      siguienteApertura = abre;
    }
    dias.push(item);
  }

  return {
    anio,
    para: datos.para,
    titulo: datos.titulo,
    dedicatoria: datos.dedicatoria,
    mensajeFinal: dias[23].desbloqueado ? datos.mensajeFinal : null,
    ahora,
    siguienteApertura,
    preview: Boolean(preview),
    dias,
  };
}

function enviar(res, status, body, tipo) {
  res.writeHead(status, {
    'Content-Type': tipo,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (url.pathname === '/api/calendario') {
    try {
      return enviar(res, 200, JSON.stringify(estadoCalendario(url.searchParams)), 'application/json; charset=utf-8');
    } catch (err) {
      console.error(err);
      return enviar(res, 500, JSON.stringify({ error: 'No se pudo leer regalos.json' }), 'application/json; charset=utf-8');
    }
  }

  if (url.pathname === '/healthz') return enviar(res, 200, 'ok', 'text/plain');

  let ruta = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
  const archivo = path.normalize(path.join(PUBLIC_DIR, ruta));
  if (!archivo.startsWith(PUBLIC_DIR + path.sep)) return enviar(res, 403, 'Prohibido', 'text/plain');

  fs.readFile(archivo, (err, contenido) => {
    if (err) return enviar(res, 404, 'No encontrado', 'text/plain');
    enviar(res, 200, contenido, MIME[path.extname(archivo)] || 'application/octet-stream');
  });
});

if (require.main === module) {
  if (process.argv.includes('--comprobar')) {
    const avisos = comprobarDatos();
    const datos = cargarDatos();
    datos.orden.forEach((id, i) => console.log(`${String(i + 1).padStart(2)}. ${id}`));
    process.exit(avisos.length ? 1 : 0);
  }
  comprobarDatos();
  server.listen(PORT, () => console.log(`Calendario de Adviento escuchando en :${PORT}`));
}
