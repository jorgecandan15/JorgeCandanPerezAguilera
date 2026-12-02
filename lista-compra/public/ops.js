// Cambios sobre la lista. Este mismo archivo lo usan el navegador (para mostrar
// el cambio al momento) y el servidor (para guardarlo), así los dos hacen exactamente lo mismo.
(function (raiz, crear) {
    if (typeof module === "object" && module.exports) module.exports = crear();
    else raiz.Ops = crear();
})(typeof self !== "undefined" ? self : this, function () {
    "use strict";

    const MAX_SUPERS = 30;
    const MAX_PRODUCTOS = 1000;
    const MAX_HISTORIAL = 200;
    const ID_RE = /^[a-z0-9-]{4,40}$/;
    const COLOR_RE = /^#[0-9a-f]{6}$/i;
    const FOTO_RE = /^\/api\/fotos\/[0-9a-f-]{36}\.(jpg|png|webp)$/;

    const INICIALES = [
        { id: "mercadona", nombre: "Mercadona", color: "#2e9e5b" },
        { id: "lidl", nombre: "Lidl", color: "#1f6fd1" },
        { id: "carrefour", nombre: "Carrefour", color: "#d64545" },
    ];

    const texto = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
    const capitalizar = s => s.charAt(0).toUpperCase() + s.slice(1);
    const numero = (v, max) => {
        const n = Number(v);
        return Number.isFinite(n) && n > 0 && n <= max ? Math.round(n * 100) / 100 : null;
    };

    const enlace = v => {
        const l = String(v ?? "").trim().slice(0, 2000);
        return /^https?:\/\/[^\s"'<>]+$/i.test(l) ? l : "";
    };
    const imagen = v => {
        const l = String(v ?? "").trim().slice(0, 2000);
        return FOTO_RE.test(l) || /^https:\/\/[^\s"'<>]+$/i.test(l) ? l : "";
    };

    function error(mensaje) {
        const e = new Error(mensaje);
        e.status = 400;
        return e;
    }

    function limpiarSuper(x) {
        if (!x || !ID_RE.test(String(x.id))) return null;
        const nombre = texto(x.nombre, 40);
        if (!nombre) return null;
        return { id: String(x.id), nombre, color: COLOR_RE.test(x.color) ? x.color : "#2e9e5b" };
    }

    function limpiarProducto(x) {
        if (!x || !ID_RE.test(String(x.id)) || !ID_RE.test(String(x.superId))) return null;
        const nombre = capitalizar(texto(x.nombre, 80));
        if (!nombre) return null;
        return {
            id: String(x.id),
            superId: String(x.superId),
            nombre,
            cantidad: numero(x.cantidad, 9999) || 1,
            precio: numero(x.precio, 100000),
            nota: texto(x.nota, 120),
            link: enlace(x.link),
            imagen: imagen(x.imagen),
            comprado: !!x.comprado,
            creado: Number(x.creado) || 0,
        };
    }

    // Supermercado según la dirección del enlace.
    const TIENDAS = [
      [/(^|\.)mercadona\.es$/, "Mercadona"], [/(^|\.)lidl\.es$/, "Lidl"], [/(^|\.)carrefour\.es$/, "Carrefour"],
      [/(^|\.)dia\.es$/, "Dia"], [/(^|\.)alcampo\.es$/, "Alcampo"], [/(^|\.)eroski\.es$/, "Eroski"],
      [/(^|\.)aldi\.es$/, "Aldi"], [/(^|\.)consum\.es$/, "Consum"], [/(^|\.)ahorramas\.com$/, "Ahorramas"],
      [/(^|\.)hipercor\.es$/, "Hipercor"], [/(^|\.)elcorteingles\.es$/, "El Corte Inglés"], [/(^|\.)bmsupermercados\.es$/, "BM"],
      [/(^|\.)gadisline\.com$/, "Gadis"], [/(^|\.)masymas\.com$/, "Masymas"], [/(^|\.)condisline\.com$/, "Condis"],
      [/(^|\.)amazon\.(es|com)$/, "Amazon"],
    ];
    function tiendaDeEnlace(url) {
      let host = "";
      try { host = new URL(url).hostname.toLowerCase(); } catch (e) { return ""; }
      const t = TIENDAS.find(([re]) => re.test(host));
      return t ? t[1] : "";
    }

    // "…/leche-semidesnatada-hacendado-brik/p/123" → "Leche semidesnatada hacendado brik"
    function nombreDelEnlace(url) {
      let ruta = "";
      try { ruta = decodeURIComponent(new URL(url).pathname); } catch (e) { return ""; }
      const trozos = ruta.split("/").filter(Boolean)
        .filter((t) => /[a-záéíóúñ]/i.test(t) && /[-_]/.test(t) && !/^(p|product|products|producto|productos|supermercado)$/i.test(t))
        .map((t) => t.replace(/\.html?$/i, "").replace(/[-_]+/g, " ").replace(/\b[a-z]?\d{5,}\b/gi, "").replace(/\s+/g, " ").trim())
        .filter((t) => t.length > 3);
      const t = trozos.sort((a, b) => b.length - a.length)[0] || "";
      return t ? (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 80) : "";
    }

    // Deja la lista con forma conocida (descarta lo que no encaje).
    function normalizar(d) {
        const s = { rev: 0, supers: [], productos: [], historial: [] };
        if (!d || typeof d !== "object" || !Array.isArray(d.supers)) {
            s.supers = INICIALES.map(x => Object.assign({}, x));
            return s;
        }
        s.rev = Number(d.rev) || 0;
        for (const x of d.supers) {
            const v = limpiarSuper(x);
            if (v && !s.supers.some(y => y.id === v.id)) s.supers.push(v);
        }
        for (const x of Array.isArray(d.productos) ? d.productos : []) {
            const v = limpiarProducto(x);
            if (v && s.supers.some(y => y.id === v.superId) && !s.productos.some(y => y.id === v.id)) s.productos.push(v);
        }
        s.historial = (Array.isArray(d.historial) ? d.historial : []).map(n => texto(n, 80)).filter(Boolean).slice(0, MAX_HISTORIAL);
        return s;
    }

    function recordar(s, nombre) {
        const clave = nombre.toLowerCase();
        s.historial = [nombre, ...s.historial.filter(n => n.toLowerCase() !== clave)].slice(0, MAX_HISTORIAL);
    }

    const insertar = (lista, item, pos) => {
        const i = Number.isInteger(pos) ? Math.max(0, Math.min(pos, lista.length)) : lista.length;
        lista.splice(i, 0, item);
    };

    // Aplica un cambio. Si lo que se cambia ya no existe, no hace nada (otro móvil pudo borrarlo).
    function aplicar(s, op) {
        if (!op || typeof op !== "object") return;
        const producto = () => s.productos.find(p => p.id === op.id);
        const superm = () => s.supers.find(x => x.id === op.id);

        switch (op.tipo) {
            case "superCrear": {
                const v = limpiarSuper(op);
                if (!v || s.supers.some(x => x.id === v.id)) return;
                if (s.supers.length >= MAX_SUPERS) throw error("Has llegado al máximo de supermercados.");
                s.supers.push(v);
                return;
            }
            case "superEditar": {
                const x = superm();
                if (!x) return;
                const nombre = texto(op.nombre, 40);
                if (nombre) x.nombre = nombre;
                if (COLOR_RE.test(op.color)) x.color = op.color;
                return;
            }
            case "superBorrar":
                s.supers = s.supers.filter(x => x.id !== op.id);
                s.productos = s.productos.filter(p => p.superId !== op.id);
                return;

            case "prodAnadir": {
                if (!s.supers.some(x => x.id === op.superId)) return;
                const v = limpiarProducto(Object.assign({}, op, { comprado: false, creado: op.creado || Date.now() }));
                if (!v || s.productos.some(p => p.id === v.id)) return;
                // Si ya está pendiente en ese súper (mismo enlace o mismo nombre), se suma la cantidad
                const igual = s.productos.find(p => p.superId === v.superId && !p.comprado &&
                    (v.link ? p.link === v.link : !p.link && p.nombre.toLowerCase() === v.nombre.toLowerCase()));
                if (igual) {
                    igual.cantidad = Math.min(9999, Math.round((igual.cantidad + v.cantidad) * 100) / 100);
                } else {
                    if (s.productos.length >= MAX_PRODUCTOS) throw error("La lista está llena. Quita los comprados.");
                    s.productos.push(v);
                }
                recordar(s, v.nombre);
                return;
            }
            case "prodEditar": {
                const p = producto();
                if (!p) return;
                if ("nombre" in op) {
                    const nombre = capitalizar(texto(op.nombre, 80));
                    if (nombre) { p.nombre = nombre; recordar(s, nombre); }
                }
                if ("cantidad" in op) p.cantidad = numero(op.cantidad, 9999) || 1;
                if ("precio" in op) p.precio = numero(op.precio, 100000);
                if ("nota" in op) p.nota = texto(op.nota, 120);
                if ("link" in op) p.link = enlace(op.link);
                if ("imagen" in op) p.imagen = imagen(op.imagen);
                if ("superId" in op && s.supers.some(x => x.id === op.superId)) p.superId = op.superId;
                if ("comprado" in op) p.comprado = !!op.comprado;
                return;
            }
            case "prodBorrar":
                s.productos = s.productos.filter(p => p.id !== op.id);
                return;

            case "limpiar":
                s.productos = s.productos.filter(p => !(p.comprado && (!op.superId || p.superId === op.superId)));
                return;

            // Deshacer un borrado: vuelve a poner cada cosa en su sitio
            case "restaurar": {
                const supers = (Array.isArray(op.supers) ? op.supers : []).slice(0, MAX_SUPERS).sort((a, b) => a.pos - b.pos);
                for (const x of supers) {
                    const v = limpiarSuper(x);
                    if (v && !s.supers.some(y => y.id === v.id) && s.supers.length < MAX_SUPERS) insertar(s.supers, v, x.pos);
                }
                const productos = (Array.isArray(op.productos) ? op.productos : []).slice(0, MAX_PRODUCTOS).sort((a, b) => a.pos - b.pos);
                for (const x of productos) {
                    const v = limpiarProducto(x);
                    if (v && s.supers.some(y => y.id === v.superId) && !s.productos.some(y => y.id === v.id) && s.productos.length < MAX_PRODUCTOS) {
                        insertar(s.productos, v, x.pos);
                    }
                }
                return;
            }
        }
    }

    return { normalizar, aplicar, ID_RE, tiendaDeEnlace, nombreDelEnlace };
});
