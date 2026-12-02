(() => {
    "use strict";

    // ===============
    // DATOS
    // ===============
    // base: lo último que dijo el servidor. pendientes: cambios hechos aquí que aún no se han guardado.
    // Lo que se ve (estado) es base + pendientes, así todo responde al momento aunque no haya cobertura.
    const CLAVE_CACHE = "lista-compra-cache-v2";
    const CLAVE_PREFS = "lista-compra-prefs";
    const COLORES = ["#2e9e5b", "#1f6fd1", "#d64545", "#e0a100", "#8e5bd6", "#e0662b", "#1aa3a3", "#c2408a"];

    const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const copiar = o => JSON.parse(JSON.stringify(o));

    let prefs = { vista: "todos", ocultarComprados: false, modo: "lista" };
    try { Object.assign(prefs, JSON.parse(localStorage.getItem(CLAVE_PREFS)) || {}); } catch (e) { /* sin almacenamiento */ }
    const guardarPrefs = () => { try { localStorage.setItem(CLAVE_PREFS, JSON.stringify(prefs)); } catch (e) { /* nada */ } };

    let base = null;
    let pendientes = [];
    let estado = null;
    let versionBase = 0;

    try {
        const c = JSON.parse(localStorage.getItem(CLAVE_CACHE));
        if (c && c.base) {
            base = Ops.normalizar(c.base);
            pendientes = Array.isArray(c.pendientes) ? c.pendientes : [];
        }
    } catch (e) { /* sin caché */ }

    function recalcular() {
        estado = Ops.normalizar(copiar(base));
        for (const op of pendientes) {
            try { Ops.aplicar(estado, op); } catch (e) { /* lo rechazará también el servidor */ }
        }
    }

    function guardarCache() {
        try { localStorage.setItem(CLAVE_CACHE, JSON.stringify({ base, pendientes })); } catch (e) { /* nada */ }
    }

    function nuevaBase(datos) {
        base = Ops.normalizar(datos);
        versionBase++;
        recalcular();
        guardarCache();
        render();
    }

    // ===============
    // UTILIDADES
    // ===============
    const $ = sel => document.querySelector(sel);
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const euros = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
    const fmtNum = n => String(Math.round(n * 100) / 100).replace(".", ",");
    const capitalizar = s => s.charAt(0).toUpperCase() + s.slice(1);
    const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

    const URL_RE = /https?:\/\/[^\s"'<>]+/i;
    const sinAcentos = t => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

    const superPorId = id => estado.supers.find(s => s.id === id);
    const productosDe = id => estado.productos.filter(p => p.superId === id);

    // "2 leche", "2x leche", "leche x2" → { nombre, cantidad }
    function interpretar(texto) {
        let t = texto.trim().replace(/\s+/g, " ");
        let cantidad = 1;
        let m;
        if ((m = t.match(/^(\d+(?:[.,]\d+)?)\s*(?:x|×)?\s+(.+)$/i))) {
            cantidad = parseFloat(m[1].replace(",", "."));
            t = m[2];
        } else if ((m = t.match(/^(.+?)\s*(?:x|×)\s*(\d+(?:[.,]\d+)?)$/i))) {
            t = m[1];
            cantidad = parseFloat(m[2].replace(",", "."));
        }
        return { nombre: capitalizar(t), cantidad: cantidad > 0 ? cantidad : 1 };
    }

    // ===============
    // PANTALLAS
    // ===============
    function mostrar(cual) {
        $("#pantalla-carga").hidden = cual !== "carga";
        $("#pantalla-codigo").hidden = cual !== "codigo";
        $("#app").hidden = cual !== "app";
    }
    const enApp = () => !$("#app").hidden;

    // ===============
    // TOAST
    // ===============
    const toastEl = $("#toast");
    let toastTimer;

    function toast(mensaje, deshacer, etiqueta = "Deshacer") {
        clearTimeout(toastTimer);
        toastEl.innerHTML = `<span>${esc(mensaje)}</span>` + (deshacer ? `<button type="button">${esc(etiqueta)}</button>` : "");
        if (deshacer) {
            toastEl.querySelector("button").onclick = () => {
                deshacer();
                toastEl.classList.remove("visible");
            };
        }
        toastEl.classList.add("visible");
        toastTimer = setTimeout(() => toastEl.classList.remove("visible"), deshacer ? 5000 : 2800);
    }

    // ===============
    // SERVIDOR
    // ===============
    async function api(metodo, ruta, cuerpo) {
        const r = await fetch(ruta, {
            method: metodo,
            headers: cuerpo ? { "Content-Type": "application/json" } : {},
            body: cuerpo ? JSON.stringify(cuerpo) : undefined,
            credentials: "same-origin",
            cache: "no-store",
        });
        let datos = null;
        try { datos = await r.json(); } catch (e) { /* sin cuerpo */ }
        if (!r.ok) {
            const e = new Error((datos && datos.error) || `Error ${r.status}`);
            e.status = r.status;
            e.datos = datos;
            throw e;
        }
        return datos;
    }

    const syncEl = $("#sync");
    function pintarSync(modo) {
        syncEl.dataset.modo = modo;
        syncEl.textContent = modo === "ok" ? "Guardado"
            : modo === "guardando" ? "Guardando…"
                : pendientes.length ? "Sin conexión · se guardará solo" : "Sin conexión";
    }

    let sincronizando = false;
    let reintentoTimer = null;
    let espera = 0;

    // Manda los cambios pendientes al servidor (en orden y por lotes).
    async function sincronizar() {
        if (sincronizando) return;
        sincronizando = true;
        clearTimeout(reintentoTimer);
        try {
            while (pendientes.length) {
                pintarSync("guardando");
                const lote = pendientes.slice(0, 100);
                const datos = await api("POST", "/api/ops", { ops: lote });
                pendientes.splice(0, lote.length);
                if (datos.errores && datos.errores.length) toast(datos.errores[0]);
                nuevaBase(datos);
            }
            espera = 0;
            pintarSync("ok");
        } catch (e) {
            problema(e);
        } finally {
            sincronizando = false;
        }
    }

    // Trae la lista del servidor (para ver lo que han cambiado en otro móvil).
    async function traer() {
        if (sincronizando) return;
        if (pendientes.length) return sincronizar();
        const v = versionBase;
        try {
            const datos = await api("GET", "/api/estado");
            if (!pendientes.length && v === versionBase && (!base || datos.rev !== base.rev)) nuevaBase(datos);
            if (!enApp()) mostrar("app");
            espera = 0;
            if (!pendientes.length) pintarSync("ok");
        } catch (e) {
            problema(e);
        }
    }

    function problema(e) {
        if (e.status === 401) return pedirCodigo(e.datos && e.datos.tieneCodigo);
        if (e.status && e.status >= 400 && e.status < 500 && e.status !== 429 && e.status !== 408) {
            // El servidor no acepta esos cambios: se descartan y se vuelve a lo guardado.
            pendientes = [];
            recalcular();
            guardarCache();
            render();
            toast(e.message);
            return;
        }
        // Sin conexión o servidor despertando: se reintenta cada vez más espaciado.
        if (e.status && !$("#pantalla-carga").hidden) {
            $("#carga-nota").hidden = false;
            $("#carga-nota").textContent = e.message;
        }
        espera = Math.min(espera ? espera * 2 : 2000, 30000);
        pintarSync("offline");
        clearTimeout(reintentoTimer);
        reintentoTimer = setTimeout(traer, espera);
    }

    // Hace un cambio: se ve al momento y se guarda por detrás.
    function hacer(op) {
        op.opId = uid();
        try {
            Ops.aplicar(estado, op);
        } catch (e) {
            toast(e.message);
            recalcular();
            return;
        }
        pendientes.push(op);
        guardarCache();
        render();
        sincronizar();
    }

    // Vigila cambios de otros móviles mientras la página está a la vista.
    setInterval(() => {
        if (document.visibilityState === "visible" && enApp()) traer();
    }, 15000);
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && enApp()) traer();
    });
    window.addEventListener("online", () => traer());

    // ===============
    // CÓDIGO DE ACCESO
    // ===============
    let creandoCodigo = false;

    function pedirCodigo(tieneCodigo) {
        creandoCodigo = !tieneCodigo;
        $("#acceso-texto").textContent = creandoCodigo
            ? "Es la primera vez: elige un código de 4 cifras. Lo necesitará cualquiera que vaya a usar la lista."
            : "Introduce el código para entrar.";
        $("#btn-codigo").textContent = creandoCodigo ? "Crear código" : "Entrar";
        $("#acceso-error").textContent = "";
        mostrar("codigo");
        $("#input-codigo").focus();
    }

    $("#form-codigo").addEventListener("submit", async e => {
        e.preventDefault();
        const input = $("#input-codigo");
        const pin = input.value.trim();
        if (!/^\d{4}$/.test(pin)) {
            $("#acceso-error").textContent = "El código tiene que tener 4 números.";
            return;
        }
        $("#btn-codigo").disabled = true;
        try {
            await api("POST", creandoCodigo ? "/api/auth/crear" : "/api/auth/entrar", { pin });
            input.value = "";
            const datos = await api("GET", "/api/estado");
            if (!pendientes.length) nuevaBase(datos);
            else { base = Ops.normalizar(datos); recalcular(); sincronizar(); }
            mostrar("app");
            render();
            pintarSync(pendientes.length ? "guardando" : "ok");
        } catch (err) {
            if (err.status === 409) pedirCodigo(!creandoCodigo);
            $("#acceso-error").textContent = err.status ? err.message : "No hay conexión. Prueba otra vez.";
            input.select();
        } finally {
            $("#btn-codigo").disabled = false;
        }
    });

    $("#input-codigo").addEventListener("input", e => {
        e.target.value = e.target.value.replace(/\D/g, "").slice(0, 4);
    });

    $("#btn-salir").addEventListener("click", async () => {
        if (pendientes.length && !confirm("Hay cambios sin guardar todavía. ¿Cerrar sesión igualmente?")) return;
        try { await api("POST", "/api/auth/salir", {}); } catch (e) { /* da igual */ }
        try { localStorage.removeItem(CLAVE_CACHE); } catch (e) { /* nada */ }
        base = null;
        pendientes = [];
        pedirCodigo(true);
    });

    // ===============
    // PINTAR
    // ===============
    const listaEl = $("#lista");
    let enfocarSuper = null;

    const seleccion = new Set();
    let busqueda = "";

    const enModoLista = () => prefs.modo !== "productos";
    const deLista = id => productosDe(id).filter(p => p.enLista);
    const normal = t => sinAcentos(String(t || ""));

    function render() {
        if (!estado) return;
        if (prefs.vista !== "todos" && !estado.supers.some(s => s.id === prefs.vista)) prefs.vista = "todos";
        for (const id of seleccion) if (!estado.productos.some(p => p.id === id)) seleccion.delete(id);
        const lista = enModoLista();

        // Lo que se está escribiendo no se pierde al repintar
        const escrito = {};
        let foco = null;
        listaEl.querySelectorAll(".anadir input").forEach(i => {
            const id = i.closest("[data-super]").dataset.super;
            if (i.value) escrito[id] = i.value;
            if (i === document.activeElement) foco = id;
        });

        const enListaTodos = estado.productos.filter(p => p.enLista);
        const pendientesN = enListaTodos.filter(p => !p.comprado).length;
        const comprados = enListaTodos.length - pendientesN;

        // Pestañas
        $("#tab-lista").setAttribute("aria-selected", lista);
        $("#tab-productos").setAttribute("aria-selected", !lista);
        $("#num-lista").textContent = pendientesN || "";
        $("#num-productos").textContent = estado.productos.length || "";

        $("#resumen").textContent = lista
            ? (enListaTodos.length === 0 ? "La lista está vacía" : `${plural(pendientesN, "pendiente", "pendientes")} · ${comprados} en el carro`)
            : plural(estado.productos.length, "producto guardado", "productos guardados");

        // Chips
        const cuenta = id => (lista ? deLista(id).filter(p => !p.comprado) : productosDe(id)).length;
        const chips = [`<button class="chip" data-vista="todos" aria-pressed="${prefs.vista === "todos"}">Todos <span class="chip__num">${lista ? pendientesN : estado.productos.length}</span></button>`];
        for (const s of estado.supers) {
            chips.push(`<button class="chip" style="--c:${s.color}" data-vista="${s.id}" aria-pressed="${prefs.vista === s.id}">
                <span class="chip__punto"></span>${esc(s.nombre)} <span class="chip__num">${cuenta(s.id)}</span></button>`);
        }
        chips.push(`<button class="chip chip--nuevo" data-accion="nuevo-super">+ Supermercado</button>`);
        $("#chips").innerHTML = chips.join("");

        // Opciones
        $("#opciones-lista").hidden = !lista;
        $("#opciones-productos").hidden = lista;
        $("#ocultar-comprados").checked = prefs.ocultarComprados;
        const enVista = enListaTodos.filter(p => p.comprado && (prefs.vista === "todos" || p.superId === prefs.vista)).length;
        const btnLimpiar = $("#btn-limpiar");
        btnLimpiar.disabled = enVista === 0;
        btnLimpiar.textContent = enVista ? `Terminar compra (${enVista})` : "Terminar compra";

        // Tarjetas
        const visibles = prefs.vista === "todos" ? estado.supers : estado.supers.filter(s => s.id === prefs.vista);
        listaEl.classList.toggle("lista--una", visibles.length === 1);
        if (estado.supers.length === 0) {
            listaEl.innerHTML = `<div class="sin-supers"><p>Aún no tienes supermercados.</p>
                <button class="btn-principal" data-accion="nuevo-super">Añadir supermercado</button></div>`;
        } else {
            let aviso = "";
            if (lista && enListaTodos.length === 0 && estado.productos.length) {
                aviso = `<div class="aviso-lista"><p>No hay nada para comprar. Elige lo que necesitas de tus productos guardados.</p>
                    <button class="btn-principal" data-modo="productos">Ir a Mis productos</button></div>`;
            }
            const tarjetas = visibles.map(tarjeta).filter(Boolean);
            listaEl.innerHTML = aviso + (tarjetas.length ? tarjetas.join("") :
                `<div class="aviso-lista"><p>Ningún producto se llama así.</p></div>`);
        }

        // Barra de selección
        const barra = $("#barra-seleccion");
        barra.hidden = lista || seleccion.size === 0;
        document.body.classList.toggle("con-barra", !barra.hidden);
        if (!barra.hidden) $("#sel-texto").textContent = plural(seleccion.size, "marcado", "marcados");

        $("#historial").innerHTML = estado.historial.map(n => `<option value="${esc(n)}">`).join("");

        for (const [id, valor] of Object.entries(escrito)) {
            const i = listaEl.querySelector(`[data-super="${id}"] .anadir input`);
            if (i) i.value = valor;
        }
        const enfocar = enfocarSuper || foco;
        if (enfocar) {
            const i = listaEl.querySelector(`[data-super="${enfocar}"] .anadir input`);
            if (i) i.focus();
        }
        enfocarSuper = null;
    }

    function tarjeta(s) {
        const lista = enModoLista();
        let mostrarP, info = "", vacio = "";

        if (lista) {
            const todos = deLista(s.id);
            const pend = todos.filter(p => !p.comprado);
            const comp = todos.filter(p => p.comprado);
            mostrarP = prefs.ocultarComprados ? pend : [...pend, ...comp];
            const total = pend.reduce((t, p) => t + (p.precio || 0) * p.cantidad, 0);
            info = pend.length ? plural(pend.length, "pendiente", "pendientes") : (todos.length ? "¡Todo listo!" : "");
            if (total > 0) info += ` · ${euros.format(total)}`;
            if (todos.length === 0) vacio = `<p class="vacio">Nada que comprar aquí.</p>`;
            else if (mostrarP.length === 0) vacio = `<p class="vacio">Todo comprado ✓</p>`;
        } else {
            const todos = productosDe(s.id);
            const q = normal(busqueda.trim());
            mostrarP = todos.filter(p => !q || normal(p.nombre).includes(q) || normal(p.nota).includes(q))
                .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
            if (q && !mostrarP.length) return "";
            info = plural(todos.length, "producto", "productos");
            if (todos.length === 0) vacio = `<p class="vacio">Aún no hay productos guardados aquí.</p>`;
        }

        return `<section class="super" style="--c:${s.color}" data-super="${s.id}">
            <header class="super__cab">
                <h2>${esc(s.nombre)}</h2>
                <span class="super__info">${info}</span>
                <button class="btn-icono" data-accion="editar-super" aria-label="Editar ${esc(s.nombre)}" title="Editar supermercado">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"/></svg>
                </button>
            </header>
            ${mostrarP.length ? `<ul class="productos">${mostrarP.map(fila).join("")}</ul>` : vacio}
            <form class="anadir" autocomplete="off">
                <input name="texto" list="historial" placeholder="${lista ? `Añadir a la lista de ${esc(s.nombre)}…` : `Guardar en ${esc(s.nombre)}…`} o pega un enlace"
                    aria-label="Añadir producto a ${esc(s.nombre)}" enterkeyhint="done" maxlength="2000">
                <button type="submit" aria-label="Añadir">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
                </button>
            </form>
        </section>`;
    }

    function fila(p) {
        const lista = enModoLista();
        const meta = [];
        if (buscando.has(p.id)) meta.push("Buscando precio y foto…");
        if (p.nota) meta.push(esc(p.nota));
        if (p.precio) meta.push(lista && p.cantidad !== 1 ? `${euros.format(p.precio)}/ud · ${euros.format(p.precio * p.cantidad)}` : euros.format(p.precio));
        const elegido = !lista && seleccion.has(p.id);

        const casilla = lista
            ? `<label class="check" title="${p.comprado ? "Desmarcar" : "Marcar como comprado"}">
                <input type="checkbox" data-accion="marcar" ${p.comprado ? "checked" : ""} aria-label="Comprado: ${esc(p.nombre)}">
                <span></span>
            </label>`
            : `<label class="check check--sel" title="Marcar para añadir a la lista">
                <input type="checkbox" data-accion="seleccionar" ${elegido ? "checked" : ""} aria-label="Elegir ${esc(p.nombre)}">
                <span></span>
            </label>`;

        const extra = lista
            ? (p.cantidad !== 1 ? `<span class="cantidad">×${fmtNum(p.cantidad)}</span>` : "")
            : (p.enLista ? `<span class="en-lista">En la lista</span>` : "");

        return `<li class="producto${lista && p.comprado ? " hecho" : ""}${elegido ? " elegido" : ""}" data-id="${p.id}">
            ${casilla}
            ${p.imagen ? `<img class="producto__foto" src="${esc(p.imagen)}" alt="Ver foto de ${esc(p.nombre)}" loading="lazy" referrerpolicy="no-referrer" data-accion="ver-foto" role="button" tabindex="0">` : ""}
            <button class="producto__cuerpo" data-accion="editar-producto" title="Editar">
                <span class="producto__nombre">${esc(p.nombre)}</span>
                ${meta.length ? `<span class="producto__meta${buscando.has(p.id) ? " producto__meta--cargando" : ""}">${meta.join(" · ")}</span>` : ""}
            </button>
            ${extra}
            <button class="btn-icono btn-borrar" data-accion="${lista ? "quitar" : "borrar"}"
                aria-label="${lista ? "Quitar de la lista" : "Borrar"} ${esc(p.nombre)}" title="${lista ? "Quitar de la lista (sigue guardado)" : "Borrar producto"}">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
            </button>
        </li>`;
    }

    // Para deshacer un borrado: guarda cada cosa con la posición que tenía
    const conPos = (lista, filtro) => lista.map((x, pos) => Object.assign({}, x, { pos })).filter(filtro);

    // ===============
    // ACCIONES
    // ===============
    document.addEventListener("click", e => {
        const modo = e.target.closest("[data-modo]");
        if (modo) {
            cambiarModo(modo.dataset.modo);
            return;
        }
        const vista = e.target.closest("[data-vista]");
        if (vista) {
            prefs.vista = vista.dataset.vista;
            guardarPrefs();
            render();
            return;
        }

        const btn = e.target.closest("[data-accion]");
        if (!btn) return;
        const accion = btn.dataset.accion;
        const li = btn.closest("[data-id]");
        const tarjetaEl = btn.closest("[data-super]");

        if (accion === "nuevo-super") abrirSuper(null);
        if (accion === "editar-super") abrirSuper(superPorId(tarjetaEl.dataset.super));
        if (accion === "editar-producto") abrirProducto(estado.productos.find(p => p.id === li.dataset.id));
        if (accion === "borrar") borrarProducto(li.dataset.id);
        if (accion === "quitar") quitarDeLista(li.dataset.id);
        if (accion === "ver-foto") verFoto(btn.getAttribute("src"), estado.productos.find(p => p.id === li.dataset.id));
    });

    document.addEventListener("keydown", e => {
        if ((e.key === "Enter" || e.key === " ") && e.target.dataset && e.target.dataset.accion === "ver-foto") {
            e.preventDefault();
            e.target.click();
        }
    });

    function cambiarModo(modo) {
        prefs.modo = modo === "productos" ? "productos" : "lista";
        guardarPrefs();
        seleccion.clear();
        busqueda = "";
        $("#buscar").value = "";
        render();
        window.scrollTo({ top: 0 });
    }

    function quitarDeLista(id) {
        const p = estado.productos.find(x => x.id === id);
        if (!p) return;
        const antes = { id, enLista: true, comprado: p.comprado };
        hacer({ tipo: "prodEditar", id, enLista: false });
        toast(`"${p.nombre}" quitado de la lista (sigue guardado)`, () => hacer({ tipo: "varios", items: [antes] }));
    }

    $("#buscar").addEventListener("input", e => {
        busqueda = e.target.value;
        render();
    });

    $("#sel-cancelar").addEventListener("click", () => {
        seleccion.clear();
        render();
    });

    $("#sel-anadir").addEventListener("click", () => {
        const ids = [...seleccion];
        const nuevos = ids.filter(id => { const p = estado.productos.find(x => x.id === id); return p && !p.enLista; });
        seleccion.clear();
        if (!nuevos.length) {
            render();
            return toast("Ya estaban todos en la lista");
        }
        hacer({ tipo: "varios", items: nuevos.map(id => ({ id, enLista: true })) });
        toast(`${plural(nuevos.length, "producto añadido", "productos añadidos")} a la lista`, () => cambiarModo("lista"), "Ver lista");
    });

    function borrarProducto(id) {
        const copia = conPos(estado.productos, p => p.id === id);
        if (!copia.length) return;
        hacer({ tipo: "prodBorrar", id });
        toast(`"${copia[0].nombre}" borrado`, () => hacer({ tipo: "restaurar", productos: copia }));
    }

    listaEl.addEventListener("change", e => {
        if (e.target.dataset.accion === "seleccionar") {
            const id = e.target.closest("[data-id]").dataset.id;
            if (e.target.checked) seleccion.add(id); else seleccion.delete(id);
            return render();
        }
        if (e.target.dataset.accion !== "marcar") return;
        hacer({ tipo: "prodEditar", id: e.target.closest("[data-id]").dataset.id, comprado: e.target.checked });
    });

    listaEl.addEventListener("submit", e => {
        e.preventDefault();
        const form = e.target;
        const texto = form.texto.value.trim();
        if (!texto) return;
        const superId = form.closest("[data-super]").dataset.super;
        const enlace = texto.match(URL_RE);
        if (enlace) {
            form.texto.value = "";
            return anadirEnlace(superId, enlace[0], texto.replace(enlace[0], " ").trim());
        }
        const { nombre, cantidad } = interpretar(texto);
        const igual = estado.productos.find(p => p.superId === superId && !p.link && p.nombre.toLowerCase() === nombre.toLowerCase());
        form.texto.value = "";
        enfocarSuper = superId;
        hacer({ tipo: "prodAnadir", id: uid(), superId, nombre, cantidad, enLista: enModoLista() });
        if (igual) avisoRepetido(igual, cantidad);
    });

    // Mensaje cuando se añade algo que ya estaba guardado
    function avisoRepetido(igual, cantidad) {
        if (!enModoLista()) return toast(`${igual.nombre} ya estaba guardado`);
        if (igual.enLista && !igual.comprado) return toast(`${igual.nombre}: ahora ×${fmtNum(Math.round((igual.cantidad + cantidad) * 100) / 100)}`);
        toast(`${igual.nombre} ya estaba guardado: añadido a la lista`);
    }

    // ===============
    // ENLACES DE PRODUCTO
    // ===============
    const buscando = new Set();

    async function leerEnlace(link) {
        return api("GET", "/api/preview?url=" + encodeURIComponent(link));
    }

    // Supermercado de la lista que corresponde a la tienda del enlace (si lo hay)
    function superDeTienda(tienda) {
        if (!tienda) return null;
        const t = sinAcentos(tienda);
        return estado.supers.find(s => sinAcentos(s.nombre) === t) || estado.supers.find(s => sinAcentos(s.nombre).includes(t)) || null;
    }

    async function anadirEnlace(superIdTarjeta, link, resto) {
        const tienda = Ops.tiendaDeEnlace(link);
        const destino = superDeTienda(tienda) || superPorId(superIdTarjeta);
        const m = resto.match(/^(\d+(?:[.,]\d+)?)\s*(?:x|×)?$/i);
        const cantidad = m ? parseFloat(m[1].replace(",", ".")) : 1;
        const igual = estado.productos.find(p => p.superId === destino.id && p.link === link);
        const id = uid();
        const provisional = Ops.nombreDelEnlace(link) || (tienda ? `Producto de ${tienda}` : "Producto");

        enfocarSuper = superIdTarjeta;
        hacer({ tipo: "prodAnadir", id, superId: destino.id, nombre: provisional, cantidad, link, enLista: enModoLista() });
        if (igual) return avisoRepetido(igual, cantidad);
        if (destino.id !== superIdTarjeta) toast(`Añadido a ${destino.nombre}`);

        buscando.add(id);
        render();
        try {
            const r = await leerEnlace(link);
            const cambios = {};
            if (r.nombre) cambios.nombre = r.nombre;
            if (r.precio) cambios.precio = r.precio;
            if (r.imagen) cambios.imagen = r.imagen;
            if (r.formato) cambios.nota = r.formato;
            if (Object.keys(cambios).length) hacer(Object.assign({ tipo: "prodEditar", id }, cambios));
            if (!r.precio && !r.imagen) {
                toast(`${tienda || "Esa tienda"} no deja leer el precio ni la foto.`, () => completarAMano(id), "Ponerlos");
            }
        } catch (e) {
            if (e.status === 401) return problema(e);
            toast("No se ha podido leer la tienda ahora.", () => completarAMano(id), "Ponerlos");
        } finally {
            buscando.delete(id);
            render();
        }
    }

    function completarAMano(id) {
        const p = estado.productos.find(x => x.id === id);
        if (p) abrirProducto(p);
    }

    // Si una foto de la tienda no carga, se quita (sin romper la fila)
    document.addEventListener("error", e => {
        if (e.target && e.target.classList && e.target.classList.contains("producto__foto")) e.target.remove();
    }, true);

    $("#ocultar-comprados").addEventListener("change", e => {
        prefs.ocultarComprados = e.target.checked;
        guardarPrefs();
        render();
    });

    $("#btn-limpiar").addEventListener("click", () => {
        const superId = prefs.vista === "todos" ? null : prefs.vista;
        const hechos = estado.productos.filter(p => p.enLista && p.comprado && (!superId || p.superId === superId));
        if (!hechos.length) return toast("No hay productos comprados aquí");
        hacer({ tipo: "limpiar", superId });
        toast(`${plural(hechos.length, "producto comprado sale", "productos comprados salen")} de la lista`,
            () => hacer({ tipo: "varios", items: hechos.map(p => ({ id: p.id, enLista: true, comprado: true })) }));
    });

    // ===============
    // COMPARTIR
    // ===============
    $("#btn-compartir").addEventListener("click", async () => {
        const supers = prefs.vista === "todos" ? estado.supers : estado.supers.filter(s => s.id === prefs.vista);
        const lineas = ["🛒 Lista de la compra"];
        for (const s of supers) {
            const ps = productosDe(s.id).filter(p => p.enLista && !p.comprado);
            if (!ps.length) continue;
            lineas.push("", s.nombre.toUpperCase());
            for (const p of ps) {
                lineas.push(`• ${p.cantidad !== 1 ? fmtNum(p.cantidad) + " × " : ""}${p.nombre}${p.nota ? ` (${p.nota})` : ""}`);
            }
        }
        if (lineas.length === 1) return toast("No hay nada pendiente que compartir");
        const texto = lineas.join("\n");

        if (navigator.share) {
            try {
                await navigator.share({ text: texto });
                return;
            } catch (err) {
                if (err && err.name === "AbortError") return;
            }
        }
        try {
            await navigator.clipboard.writeText(texto);
            toast("Lista copiada al portapapeles");
        } catch (err) {
            toast("No se pudo copiar la lista");
        }
    });

    // ===============
    // DIÁLOGO SUPERMERCADO
    // ===============
    const dlgSuper = $("#dlg-super");
    const formSuper = $("#form-super");
    let superEditando = null;

    function abrirSuper(s) {
        superEditando = s ? s.id : null;
        $("#dlg-super-titulo").textContent = s ? "Editar supermercado" : "Nuevo supermercado";
        $("#btn-borrar-super").hidden = !s;
        formSuper.nombre.value = s ? s.nombre : "";

        const usados = estado.supers.map(x => x.color);
        const elegido = s ? s.color : (COLORES.find(c => !usados.includes(c)) || COLORES[0]);
        const colores = COLORES.includes(elegido) ? COLORES : [elegido, ...COLORES];
        $("#colores").innerHTML = colores.map(c => `<label style="--c:${c}">
            <input type="radio" name="color" value="${c}" ${c === elegido ? "checked" : ""} aria-label="Color ${c}"><span></span></label>`).join("");

        dlgSuper.showModal();
        formSuper.nombre.focus();
    }

    formSuper.addEventListener("submit", e => {
        e.preventDefault();
        const nombre = formSuper.nombre.value.trim();
        if (!nombre) return;
        const color = formSuper.color.value;
        dlgSuper.close();
        if (superEditando) {
            hacer({ tipo: "superEditar", id: superEditando, nombre, color });
        } else {
            const id = uid();
            if (prefs.vista !== "todos") { prefs.vista = id; guardarPrefs(); }
            enfocarSuper = id;
            hacer({ tipo: "superCrear", id, nombre, color });
        }
    });

    $("#btn-borrar-super").addEventListener("click", () => {
        const s = superPorId(superEditando);
        if (!s) return dlgSuper.close();
        const n = productosDe(s.id).length;
        if (n && !confirm(`¿Eliminar ${s.nombre} y sus ${plural(n, "producto", "productos")}?`)) return;
        dlgSuper.close();
        const supers = conPos(estado.supers, x => x.id === s.id);
        const productos = conPos(estado.productos, p => p.superId === s.id);
        hacer({ tipo: "superBorrar", id: s.id });
        toast(`${s.nombre} eliminado`, () => hacer({ tipo: "restaurar", supers, productos }));
    });

    // ===============
    // DIÁLOGO PRODUCTO
    // ===============
    const dlgProducto = $("#dlg-producto");
    const formProducto = $("#form-producto");
    let productoEditando = null;
    let fotoElegida = "";
    let lecturaN = 0;

    const pista = t => { $("#dlg-pista").textContent = t || ""; };

    function pintarFoto() {
        const img = $("#dlg-foto-img");
        img.hidden = !fotoElegida;
        $("#dlg-foto-vacia").hidden = !!fotoElegida;
        if (fotoElegida) img.src = fotoElegida; else img.removeAttribute("src");
        $("#btn-quitar-foto").hidden = !fotoElegida;
    }

    function pintarEnlace() {
        const l = formProducto.link.value.trim();
        const a = $("#dlg-abrir");
        a.hidden = !/^https?:\/\//i.test(l);
        if (!a.hidden) a.href = l;
        $("#btn-leer-enlace").disabled = a.hidden;
    }

    $("#dlg-foto-img").addEventListener("error", () => {
        if (!fotoElegida) return;
        fotoElegida = "";
        pintarFoto();
        pista("La tienda no deja mostrar esa foto. Puedes subir una tú (por ejemplo, una captura).");
    });

    formProducto.link.addEventListener("input", pintarEnlace);

    $("#btn-leer-enlace").addEventListener("click", async () => {
        const link = formProducto.link.value.trim();
        if (!/^https?:\/\//i.test(link)) return;
        const n = ++lecturaN;
        const btn = $("#btn-leer-enlace");
        btn.disabled = true;
        pista("Mirando la tienda…");
        try {
            const r = await leerEnlace(link);
            if (n !== lecturaN || !dlgProducto.open) return;
            const actual = formProducto.nombre.value.trim();
            if (r.nombre && (!actual || actual === Ops.nombreDelEnlace(link) || /^Producto( de |$)/.test(actual))) formProducto.nombre.value = r.nombre;
            if (r.precio) formProducto.precio.value = r.precio;
            if (r.imagen) { fotoElegida = r.imagen; pintarFoto(); }
            if (r.formato && !formProducto.nota.value.trim()) formProducto.nota.value = r.formato;
            pista(r.precio || r.imagen ? "Precio y foto actualizados. Pulsa Guardar para quedártelos."
                : "Esa tienda no deja leer el precio ni la foto. Puedes ponerlos tú.");
        } catch (e) {
            if (n === lecturaN) pista("No se ha podido mirar la tienda. Prueba otra vez en un momento.");
        } finally {
            if (n === lecturaN) btn.disabled = false;
        }
    });

    $("#btn-quitar-foto").addEventListener("click", () => {
        fotoElegida = "";
        pintarFoto();
    });

    // Reduce la foto en el móvil (máx. 800 px) y la sube.
    $("#input-foto").addEventListener("change", async e => {
        const archivo = e.target.files && e.target.files[0];
        e.target.value = "";
        if (archivo) subirFoto(archivo);
    });

    async function subirFoto(archivo) {
        pista("Subiendo foto…");
        try {
            const data = await reducirFoto(archivo);
            const r = await api("POST", "/api/fotos", { data });
            fotoElegida = r.url;
            pintarFoto();
            pista("Foto lista. Pulsa Guardar para quedártela.");
        } catch (err) {
            pista(err.status ? err.message : "No se ha podido subir la foto. Hace falta conexión.");
        }
    }

    const PISTA_COPIAR = "En la web de la tienda, mantén pulsada la foto del producto, elige «Copiar» y vuelve aquí a «Pegar foto».";

    if (navigator.clipboard && navigator.clipboard.read) {
        $("#btn-pegar-foto").hidden = false;
        $("#btn-pegar-foto").addEventListener("click", async () => {
            try {
                for (const item of await navigator.clipboard.read()) {
                    const tipo = item.types.find(t => t.startsWith("image/"));
                    if (tipo) return subirFoto(await item.getType(tipo));
                }
                pista("No hay ninguna foto copiada. " + PISTA_COPIAR);
            } catch (e) {
                pista("No se ha podido leer lo copiado. " + PISTA_COPIAR);
            }
        });
    }

    dlgProducto.addEventListener("paste", e => {
        const archivo = [...((e.clipboardData && e.clipboardData.files) || [])].find(f => f.type.startsWith("image/"));
        if (!archivo) return;
        e.preventDefault();
        subirFoto(archivo);
    });

    function reducirFoto(archivo) {
        return new Promise((ok, ko) => {
            const url = URL.createObjectURL(archivo);
            const img = new Image();
            img.onload = () => {
                const escala = Math.min(1, 800 / Math.max(img.width, img.height));
                const c = document.createElement("canvas");
                c.width = Math.round(img.width * escala);
                c.height = Math.round(img.height * escala);
                const ctx = c.getContext("2d");
                ctx.fillStyle = "#fff";
                ctx.fillRect(0, 0, c.width, c.height);
                ctx.drawImage(img, 0, 0, c.width, c.height);
                URL.revokeObjectURL(url);
                ok(c.toDataURL("image/jpeg", 0.82));
            };
            img.onerror = () => {
                URL.revokeObjectURL(url);
                ko(new Error("No se ha podido leer esa foto."));
            };
            img.src = url;
        });
    }

    function abrirProducto(p) {
        if (!p) return;
        productoEditando = p.id;
        lecturaN++;
        fotoElegida = p.imagen || "";
        formProducto.link.value = p.link || "";
        pista(p.link && !p.imagen ? (navigator.clipboard && navigator.clipboard.read
            ? "Si la tienda no deja leer la foto: " + PISTA_COPIAR.charAt(0).toLowerCase() + PISTA_COPIAR.slice(1)
            : "Si la tienda no deja leer la foto, haz una captura del producto y súbela con «Subir foto».") : "");
        pintarFoto();
        pintarEnlace();
        formProducto.nombre.value = p.nombre;
        formProducto.enLista.checked = !!p.enLista;
        formProducto.cantidad.value = p.cantidad;
        formProducto.precio.value = p.precio ?? "";
        formProducto.nota.value = p.nota || "";
        $("#select-super").innerHTML = estado.supers.map(s =>
            `<option value="${s.id}" ${s.id === p.superId ? "selected" : ""}>${esc(s.nombre)}</option>`).join("");
        dlgProducto.showModal();
    }

    formProducto.addEventListener("submit", e => {
        e.preventDefault();
        const p = estado.productos.find(x => x.id === productoEditando);
        dlgProducto.close();
        if (!p) return toast("Ese producto ya no está en la lista");
        const nombre = formProducto.nombre.value.trim();
        if (!nombre) return;
        const superId = formProducto.super.value;
        hacer({
            tipo: "prodEditar",
            id: p.id,
            nombre,
            cantidad: formProducto.cantidad.value,
            precio: formProducto.precio.value,
            nota: formProducto.nota.value,
            link: formProducto.link.value,
            imagen: fotoElegida,
            enLista: formProducto.enLista.checked,
            superId,
        });
        if (superId !== p.superId && superPorId(superId)) toast(`${capitalizar(nombre)} movido a ${superPorId(superId).nombre}`);
    });

    $("#btn-borrar-producto").addEventListener("click", () => {
        dlgProducto.close();
        borrarProducto(productoEditando);
    });

    // ===============
    // FOTO EN GRANDE
    // ===============
    const dlgVisor = $("#dlg-visor");
    function verFoto(src, p) {
        if (!src) return;
        const img = $("#visor-img");
        img.src = src.replace(/([?&])(h|w)=\d+/g, "$1$2=1200"); // Mercadona: la foto en más resolución
        img.onerror = () => { img.onerror = null; img.src = src; };
        img.alt = p ? p.nombre : "";
        $("#visor-nombre").textContent = p ? p.nombre : "";
        dlgVisor.showModal();
    }
    $("#dlg-foto").addEventListener("click", () => {
        if (fotoElegida) verFoto(fotoElegida, { nombre: formProducto.nombre.value });
    });
    dlgVisor.addEventListener("click", () => dlgVisor.close());

    for (const dlg of [dlgSuper, dlgProducto]) {
        dlg.querySelector("[data-cerrar]").addEventListener("click", () => dlg.close());
        dlg.addEventListener("click", e => {
            if (e.target === dlg) dlg.close();
        });
    }

    // ===============
    // ARRANQUE
    // ===============
    if (base) {
        // Lo último que se vio, al momento; luego se pone al día con el servidor.
        recalcular();
        mostrar("app");
        render();
        pintarSync(pendientes.length ? "guardando" : "ok");
    } else {
        mostrar("carga");
        setTimeout(() => { $("#carga-nota").hidden = false; }, 4000);
    }
    traer();

    if ("serviceWorker" in navigator) {
        // Si llega una versión nueva de la web, la página se recarga sola una vez para usarla.
        // (Los cambios sin guardar están en el móvil y se mandan después de recargar.)
        const habiaVersion = !!navigator.serviceWorker.controller;
        let recargando = false;
        navigator.serviceWorker.addEventListener("controllerchange", () => {
            if (!habiaVersion || recargando || document.querySelector("dialog[open]")) return;
            recargando = true;
            location.reload();
        });
        navigator.serviceWorker.register("/sw.js").then(reg => {
            document.addEventListener("visibilitychange", () => {
                if (document.visibilityState === "visible") reg.update().catch(() => {});
            });
        }).catch(() => { /* sin caché sin conexión */ });
    }
})();
