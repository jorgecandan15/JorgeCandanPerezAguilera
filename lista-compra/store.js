// Guarda la lista en un archivo lista.json dentro de un repositorio PRIVADO de GitHub
// (Render gratis borra los archivos del servidor cada vez que se duerme).
// Va en una rama propia ("lista-compra-datos") para no tocar el código ni redesplegar nada.
// Sin GITHUB_TOKEN (en local) usa data/lista.json en el disco.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const Ops = require("./public/ops.js");

const REPO = process.env.GITHUB_REPO || "jorgecandan15/regalos-navidad";
const RAMA = process.env.GITHUB_BRANCH || "lista-compra-datos";
const ARCHIVO = "lista.json";
const TOKEN = process.env.GITHUB_TOKEN || "";
const LOCAL = path.join(__dirname, "data", ARCHIVO);

// Clave para firmar las sesiones: APP_SECRET si existe; si no, sale del token de GitHub.
const SECRETO = process.env.APP_SECRET
    || (TOKEN ? crypto.createHash("sha256").update("lista-compra:sesion:" + TOKEN).digest("hex") : "")
    || (process.env.RENDER ? "" : "solo-para-pruebas-en-local");

async function gh(metodo, url, cuerpo) {
    const r = await fetch(`https://api.github.com/repos/${REPO}${url}`, {
        method: metodo,
        headers: {
            Authorization: `Bearer ${TOKEN}`,
            Accept: "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "lista-compra",
        },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
    });
    const datos = await r.json().catch(() => null);
    if (!r.ok) {
        const e = new Error(`GitHub ${r.status}: ${datos && datos.message}`);
        e.status = r.status;
        throw e;
    }
    return datos;
}

// ---------- Leer ----------
let datos = null;
let cargando = null;
let sha = null;

function preparar(crudo) {
    const d = Ops.normalizar(crudo);
    d.auth = crudo && crudo.auth && typeof crudo.auth === "object" ? crudo.auth : null;
    d.recientes = crudo && Array.isArray(crudo.recientes) ? crudo.recientes.slice(-500) : [];
    return d;
}

async function cargar() {
    if (!TOKEN) {
        try { return preparar(JSON.parse(fs.readFileSync(LOCAL, "utf8"))); } catch { return preparar(null); }
    }
    try {
        const r = await gh("GET", `/contents/${ARCHIVO}?ref=${encodeURIComponent(RAMA)}`);
        sha = r.sha;
        return preparar(JSON.parse(Buffer.from(r.content, "base64").toString("utf8")));
    } catch (e) {
        if (e.status !== 404) throw e; // 404: aún no hay rama o archivo → lista nueva
        sha = null;
        return preparar(null);
    }
}

function get() {
    if (datos) return Promise.resolve(datos);
    if (!cargando) cargando = cargar().then(d => (datos = d)).finally(() => { cargando = null; });
    return cargando;
}

// ---------- Guardar ----------
let ramaLista = false;

// Crea la rama de datos vacía (sin el código del repositorio) si todavía no existe.
async function asegurarRama() {
    if (ramaLista) return;
    try {
        await gh("GET", `/branches/${encodeURIComponent(RAMA)}`);
    } catch (e) {
        if (e.status !== 404) throw e;
        const arbol = await gh("POST", "/git/trees", {
            tree: [{ path: "LEEME.md", mode: "100644", type: "blob", content: "Datos de la web de la lista de la compra (no tocar a mano).\n" }],
        });
        const commit = await gh("POST", "/git/commits", { message: "Datos de la lista de la compra", tree: arbol.sha, parents: [] });
        await gh("POST", "/git/refs", { ref: `refs/heads/${RAMA}`, sha: commit.sha });
    }
    ramaLista = true;
}

async function escribir() {
    const texto = JSON.stringify(datos, null, 1) + "\n"; // foto de este momento
    if (!TOKEN) {
        fs.mkdirSync(path.dirname(LOCAL), { recursive: true });
        fs.writeFileSync(LOCAL, texto);
        return;
    }
    await asegurarRama();
    const cuerpo = { message: "Lista actualizada", content: Buffer.from(texto).toString("base64"), branch: RAMA };
    if (sha) cuerpo.sha = sha;
    try {
        sha = (await gh("PUT", `/contents/${ARCHIVO}`, cuerpo)).content.sha;
    } catch (e) {
        // El archivo cambió por otro lado (o no sabíamos su sha): manda lo que hay en memoria.
        if (e.status !== 409 && e.status !== 422) throw e;
        const actual = await gh("GET", `/contents/${ARCHIVO}?ref=${encodeURIComponent(RAMA)}`).catch(() => null);
        if (actual && actual.sha) cuerpo.sha = actual.sha; else delete cuerpo.sha;
        sha = (await gh("PUT", `/contents/${ARCHIVO}`, cuerpo)).content.sha;
    }
}

// Los cambios que llegan mientras se guarda se juntan en el siguiente guardado
// (al marcar productos rápido en la tienda no se hace un guardado por toque).
let version = 0;
let guardada = 0;
let enCurso = Promise.resolve();
let siguiente = null;
let reintento = null;

function asegurarGuardado() {
    if (guardada >= version) return Promise.resolve();
    if (siguiente) return siguiente;
    const p = enCurso.catch(() => {}).then(async () => {
        siguiente = null;
        const v = version;
        if (guardada >= v) return;
        try {
            await escribir();
            guardada = Math.max(guardada, v);
        } catch (e) {
            console.error("No se pudo guardar:", e.message);
            clearTimeout(reintento);
            reintento = setTimeout(() => asegurarGuardado().catch(() => {}), 15000);
            throw e;
        }
    });
    siguiente = p;
    enCurso = p;
    return p;
}

// Llamar después de cambiar `datos`. Termina cuando el cambio está guardado.
function guardar() {
    version++;
    return asegurarGuardado();
}

// ---------- Fotos subidas (fotos/<nombre> en la misma rama) ----------
const FOTOS_LOCAL = path.join(__dirname, "data", "fotos");
const cacheFotos = new Map();

function guardarFoto(nombre, buf) {
    // Va en la misma cola que la lista: dos guardados a la vez en la rama chocarían.
    const p = enCurso.catch(() => {}).then(async () => {
        if (!TOKEN) {
            fs.mkdirSync(FOTOS_LOCAL, { recursive: true });
            fs.writeFileSync(path.join(FOTOS_LOCAL, nombre), buf);
        } else {
            await asegurarRama();
            await gh("PUT", `/contents/fotos/${nombre}`, { message: "Foto añadida", content: buf.toString("base64"), branch: RAMA });
        }
        cacheFotos.set(nombre, buf);
    });
    enCurso = p;
    return p;
}

async function leerFoto(nombre) {
    if (cacheFotos.has(nombre)) return cacheFotos.get(nombre);
    const buf = TOKEN
        ? Buffer.from((await gh("GET", `/contents/fotos/${nombre}?ref=${encodeURIComponent(RAMA)}`)).content, "base64")
        : fs.readFileSync(path.join(FOTOS_LOCAL, nombre));
    if (cacheFotos.size > 200) cacheFotos.clear();
    cacheFotos.set(nombre, buf);
    return buf;
}

module.exports = {
    get,
    guardarFoto,
    leerFoto,
    guardar,
    pendiente: () => guardada < version,
    asegurarGuardado,
    usaGitHub: () => !!TOKEN,
    secreto: () => SECRETO,
    donde: () => (TOKEN ? `GitHub ${REPO} (rama ${RAMA})` : LOCAL),
};
