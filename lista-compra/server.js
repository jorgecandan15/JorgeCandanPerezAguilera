// Lista de la compra por supermercados — servidor sin dependencias.
const http = require("http");
const fs = require("fs");
const path = require("path");
const store = require("./store");
const auth = require("./auth");
const Ops = require("./public/ops.js");
const crypto = require("crypto");
const { preview } = require("./preview");

const FOTO_NOMBRE = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;
const FOTO_TIPOS = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };

const PORT = process.env.PORT || 3000;
// Cambia en cada despliegue de Render: así los móviles saben que hay versión nueva.
const VERSION = (process.env.RENDER_GIT_COMMIT || String(Date.now())).slice(0, 12);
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
    "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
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

function leerCuerpo(req, max = 256 * 1024) {
    return new Promise((ok, ko) => {
        // Solo JSON: un formulario de otra web no puede mandar esto sin permiso del navegador.
        if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) return ko(new HttpError(415, "Formato no válido."));
        const trozos = [];
        let n = 0;
        req.on("data", c => {
            n += c.length;
            if (n > max) {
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

    // Nombre, precio y foto a partir del enlace del producto.
    if (ruta === "/api/preview" && req.method === "GET") {
        let u;
        try { u = new URL(new URL(req.url, "http://localhost").searchParams.get("url") || ""); } catch { throw new HttpError(400, "Enlace no válido."); }
        if (!/^https?:$/.test(u.protocol)) throw new HttpError(400, "Enlace no válido.");
        return json(res, 200, await preview(u.href));
    }

    // Foto subida desde el móvil (ya reducida en el navegador).
    if (ruta === "/api/fotos" && req.method === "POST") {
        const m = String((await leerCuerpo(req, 1024 * 1024)).data || "").match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
        if (!m) throw new HttpError(400, "Esa foto no se puede usar. Prueba con una JPG o PNG.");
        const buf = Buffer.from(m[2], "base64");
        const ok = (m[1] === "jpeg" && buf[0] === 0xff && buf[1] === 0xd8) ||
            (m[1] === "png" && buf.slice(0, 4).toString("hex") === "89504e47") ||
            (m[1] === "webp" && buf.slice(8, 12).toString() === "WEBP");
        if (!ok) throw new HttpError(400, "Esa foto no se puede usar. Prueba con una JPG o PNG.");
        if (buf.length > 600000) throw new HttpError(413, "La foto es demasiado grande.");
        const nombre = crypto.randomUUID() + "." + (m[1] === "jpeg" ? "jpg" : m[1]);
        await store.guardarFoto(nombre, buf);
        return json(res, 200, { url: "/api/fotos/" + nombre });
    }

    if (ruta.startsWith("/api/fotos/") && req.method === "GET") {
        const nombre = ruta.slice("/api/fotos/".length);
        if (!FOTO_NOMBRE.test(nombre)) throw new HttpError(404, "No existe esa foto.");
        let buf;
        try { buf = await store.leerFoto(nombre); } catch { throw new HttpError(404, "No existe esa foto."); }
        res.writeHead(200, { "Content-Type": FOTO_TIPOS[nombre.split(".").pop()], "Cache-Control": "private, max-age=31536000, immutable", ...SEGURIDAD });
        return res.end(buf);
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
        if (ruta === "/sw.js") contenido = Buffer.from(contenido.toString("utf8").replace("__VERSION__", VERSION));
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
