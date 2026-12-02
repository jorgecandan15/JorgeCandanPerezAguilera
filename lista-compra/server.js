// Lista de la compra por supermercados — servidor sin dependencias.
const http = require("http");
const fs = require("fs");
const path = require("path");
const store = require("./store");
const auth = require("./auth");
const Ops = require("./public/ops.js");

const PORT = process.env.PORT || 3000;
const PUBLICO = path.join(__dirname, "public");

const MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".webmanifest": "application/manifest+json",
};

const SEGURIDAD = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

class HttpError extends Error {
    constructor(status, mensaje, extra) {
        super(mensaje);
        this.status = status;
        this.extra = extra;
    }
}

function json(res, status, obj) {
    res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...SEGURIDAD });
    res.end(JSON.stringify(obj));
}

function leerCuerpo(req) {
    return new Promise((ok, ko) => {
        // Solo JSON: un formulario de otra web no puede mandar esto sin permiso del navegador.
        if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return ko(new HttpError(415, "Formato no válido."));
        const trozos = [];
        let n = 0;
        req.on("data", c => {
            n += c.length;
            if (n > 256 * 1024) {
                ko(new HttpError(413, "Demasiados cambios de golpe."));
                req.destroy();
            } else trozos.push(c);
        });
        req.on("end", () => {
            try { ok(JSON.parse(Buffer.concat(trozos).toString("utf8") || "{}")); } catch { ko(new HttpError(400, "Datos no válidos.")); }
        });
        req.on("error", ko);
    });
}

const vista = d => ({ rev: d.rev, supers: d.supers, productos: d.productos, historial: d.historial });

async function api(req, res, ruta) {
    if (process.env.RENDER && !store.usaGitHub()) {
        throw new HttpError(503, "Falta poner GITHUB_TOKEN en Render: sin él la lista no se puede guardar.");
    }
    const secreto = store.secreto();
    const d = await store.get();

    // ---------- Código de acceso ----------
    if (ruta === "/api/auth/crear" || ruta === "/api/auth/entrar") {
        if (req.method !== "POST") throw new HttpError(405, "Método no permitido.");
        const pin = String((await leerCuerpo(req)).pin || "");
        if (!auth.PIN_RE.test(pin)) throw new HttpError(400, "El código tiene que tener 4 números.");

        if (ruta === "/api/auth/crear") {
            if (d.auth) throw new HttpError(409, "Ya hay un código. Introdúcelo para entrar.");
            const rec = await auth.crearPin(pin);
            if (d.auth) throw new HttpError(409, "Ya hay un código. Introdúcelo para entrar.");
            d.auth = rec;
            await store.guardar();
            auth.abrirSesion(res, rec, secreto);
            return json(res, 200, { ok: true });
        }

        const espera = auth.bloqueado();
        if (espera) throw new HttpError(429, `Demasiados intentos. Espera ${espera} s.`);
        if (!d.auth) throw new HttpError(409, "Todavía no hay código: créalo primero.");
        if (!(await auth.comprobarPin(pin, d.auth))) {
            auth.fallo();
            const w = auth.bloqueado();
            throw new HttpError(w ? 429 : 401, w ? `Código incorrecto. Espera ${w} s para volver a probar.` : "Código incorrecto.", { tieneCodigo: true });
        }
        auth.acierto();
        auth.abrirSesion(res, d.auth, secreto);
        return json(res, 200, { ok: true });
    }

    if (ruta === "/api/auth/salir" && req.method === "POST") {
        auth.cerrarSesion(res);
        return json(res, 200, { ok: true });
    }

    // Todo lo demás necesita haber entrado con el código.
    if (!auth.dentro(req, d.auth, secreto)) {
        throw new HttpError(401, d.auth ? "Introduce el código." : "Crea un código para empezar.", { tieneCodigo: !!d.auth });
    }

    if (ruta === "/api/estado" && req.method === "GET") return json(res, 200, vista(d));

    // Lote de cambios hechos en un móvil. Cada uno lleva un opId: si llega dos veces
    // (por ejemplo, al reintentar sin cobertura) solo se aplica una.
    if (ruta === "/api/ops" && req.method === "POST") {
        const cuerpo = await leerCuerpo(req);
        const ops = Array.isArray(cuerpo.ops) ? cuerpo.ops.slice(0, 200) : [];
        const errores = [];
        let cambios = 0;
        for (const op of ops) {
            const opId = String((op && op.opId) || "");
            if (!/^[a-z0-9]{6,40}$/.test(opId) || d.recientes.includes(opId)) continue;
            try { Ops.aplicar(d, op); } catch (e) { errores.push(e.message); }
            d.recientes.push(opId);
            cambios++;
        }
        if (cambios) {
            d.recientes = d.recientes.slice(-500);
            d.rev += 1;
            await store.guardar();
        } else if (store.pendiente()) {
            await store.asegurarGuardado(); // un guardado anterior falló: se reintenta
        }
        return json(res, 200, { ...vista(d), errores });
    }

    throw new HttpError(404, "No existe.");
}

function estatico(req, res, ruta) {
    if (req.method !== "GET" && req.method !== "HEAD") return json(res, 405, { error: "Método no permitido." });
    let archivo;
    try {
        archivo = path.normalize(path.join(PUBLICO, ruta === "/" ? "/index.html" : decodeURIComponent(ruta)));
    } catch {
        return json(res, 400, { error: "Ruta no válida." });
    }
    if (!archivo.startsWith(PUBLICO + path.sep)) return json(res, 403, { error: "Prohibido." });
    fs.readFile(archivo, (err, contenido) => {
        if (err) {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", ...SEGURIDAD });
            return res.end("No encontrado");
        }
        res.writeHead(200, { "Content-Type": MIME[path.extname(archivo)] || "application/octet-stream", "Cache-Control": "no-cache", ...SEGURIDAD });
        res.end(req.method === "HEAD" ? undefined : contenido);
    });
}

const servidor = http.createServer(async (req, res) => {
    const ruta = new URL(req.url, "http://localhost").pathname;
    if (ruta === "/healthz") return json(res, 200, { ok: true });
    if (!ruta.startsWith("/api/")) return estatico(req, res, ruta);
    try {
        await api(req, res, ruta);
    } catch (err) {
        const propio = err instanceof HttpError;
        if (!propio) console.error(err);
        json(res, propio ? err.status : 503, {
            error: propio ? err.message : "El servidor no ha podido leer o guardar la lista. Se reintentará solo.",
            ...(err.extra || {}),
        });
    }
});

servidor.listen(PORT, () => {
    console.log(`Lista de la compra en http://localhost:${PORT} (datos en ${store.donde()})`);
    store.get().catch(e => console.error("No se pudo cargar la lista al arrancar:", e.message));
});
