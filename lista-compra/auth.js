// Un código de 4 cifras para entrar (el mismo para todos los que usen la lista)
// y una sesión firmada en una cookie. El código se guarda solo como hash scrypt.
const crypto = require("crypto");

const COOKIE = "lista_sesion";
const MAX_AGE = 365 * 24 * 3600; // un año
const PIN_RE = /^\d{4}$/;

function hash(pin, sal) {
    return new Promise((ok, ko) =>
        crypto.scrypt(pin, Buffer.from(sal, "base64url"), 32, { N: 16384, r: 8, p: 1 },
            (err, buf) => (err ? ko(err) : ok(buf.toString("base64url")))));
}

async function crearPin(pin) {
    const sal = crypto.randomBytes(16).toString("base64url");
    return { sal, hash: await hash(pin, sal), v: crypto.randomBytes(6).toString("base64url"), creado: Date.now() };
}

async function comprobarPin(pin, rec) {
    if (!rec || !rec.sal || !rec.hash) return false;
    const a = Buffer.from(await hash(pin, rec.sal));
    const b = Buffer.from(rec.hash);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const clave = secreto => crypto.createHash("sha256").update("lista-compra:cookie:" + secreto).digest();

function firmar(datos, secreto) {
    const cuerpo = Buffer.from(JSON.stringify(datos)).toString("base64url");
    return cuerpo + "." + crypto.createHmac("sha256", clave(secreto)).update(cuerpo).digest("base64url");
}

function verificar(token, secreto) {
    const [cuerpo, mac] = String(token || "").split(".");
    if (!cuerpo || !mac) return null;
    const esperado = crypto.createHmac("sha256", clave(secreto)).update(cuerpo).digest("base64url");
    if (esperado.length !== mac.length || !crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(mac))) return null;
    try { return JSON.parse(Buffer.from(cuerpo, "base64url").toString("utf8")); } catch { return null; }
}

function leerCookie(req) {
    const c = String(req.headers.cookie || "").split(/;\s*/).find(x => x.startsWith(COOKIE + "="));
    return c ? decodeURIComponent(c.slice(COOKIE.length + 1)) : "";
}

const seguro = () => (process.env.RENDER ? "; Secure" : "");

function abrirSesion(res, rec, secreto) {
    const token = firmar({ v: rec.v, iat: Date.now() }, secreto);
    res.setHeader("Set-Cookie", `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${seguro()}`);
}

function cerrarSesion(res) {
    res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${seguro()}`);
}

// Dentro si la cookie es válida y el código no ha cambiado desde que se entró.
function dentro(req, rec, secreto) {
    const p = verificar(leerCookie(req), secreto);
    return !!(p && rec && p.v === rec.v);
}

// Freno a quien prueba códigos: tras 5 fallos hay que esperar; cada fallo más, el doble (máx. 15 min).
const fallos = { n: 0, hasta: 0 };
const bloqueado = () => (fallos.hasta > Date.now() ? Math.ceil((fallos.hasta - Date.now()) / 1000) : 0);
function fallo() {
    fallos.n += 1;
    if (fallos.n >= 5) fallos.hasta = Date.now() + Math.min(15 * 60, 30 * 2 ** (fallos.n - 5)) * 1000;
}
function acierto() {
    fallos.n = 0;
    fallos.hasta = 0;
}

module.exports = { PIN_RE, crearPin, comprobarPin, abrirSesion, cerrarSesion, dentro, bloqueado, fallo, acierto };
