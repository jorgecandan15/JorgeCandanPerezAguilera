(() => {
    "use strict";

    // ===============
    // DATOS Y GUARDADO
    // ===============
    const CLAVE = "lista-compra-v1";
    const COLORES = ["#2e9e5b", "#1f6fd1", "#d64545", "#e0a100", "#8e5bd6", "#e0662b", "#1aa3a3", "#c2408a"];

    const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

    function estadoInicial() {
        return {
            supers: [
                { id: uid(), nombre: "Mercadona", color: "#2e9e5b" },
                { id: uid(), nombre: "Lidl", color: "#1f6fd1" },
                { id: uid(), nombre: "Carrefour", color: "#d64545" },
            ],
            productos: [],
            historial: [],
            vista: "todos",
            ocultarComprados: false,
        };
    }

    function cargar() {
        try {
            const datos = JSON.parse(localStorage.getItem(CLAVE));
            if (datos && Array.isArray(datos.supers) && Array.isArray(datos.productos)) {
                return Object.assign(estadoInicial(), datos);
            }
        } catch (e) { /* sin almacenamiento: empezamos de cero */ }
        return estadoInicial();
    }

    function guardar() {
        try {
            localStorage.setItem(CLAVE, JSON.stringify(estado));
        } catch (e) { /* modo privado o almacenamiento bloqueado */ }
    }

    let estado = cargar();
    if (estado.vista !== "todos" && !estado.supers.some(s => s.id === estado.vista)) estado.vista = "todos";

    // ===============
    // UTILIDADES
    // ===============
    const $ = sel => document.querySelector(sel);
    const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const euros = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR" });
    const fmtNum = n => String(Math.round(n * 100) / 100).replace(".", ",");
    const capitalizar = s => s.charAt(0).toUpperCase() + s.slice(1);
    const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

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

    function recordar(nombre) {
        const clave = nombre.toLowerCase();
        estado.historial = [nombre, ...estado.historial.filter(n => n.toLowerCase() !== clave)].slice(0, 200);
    }

    // ===============
    // TOAST
    // ===============
    const toastEl = $("#toast");
    let toastTimer;

    function toast(mensaje, deshacer) {
        clearTimeout(toastTimer);
        toastEl.innerHTML = `<span>${esc(mensaje)}</span>` + (deshacer ? `<button type="button">Deshacer</button>` : "");
        if (deshacer) {
            toastEl.querySelector("button").onclick = () => {
                deshacer();
                toastEl.classList.remove("visible");
            };
        }
        toastEl.classList.add("visible");
        toastTimer = setTimeout(() => toastEl.classList.remove("visible"), deshacer ? 5000 : 2500);
    }

    // Guarda una copia para poder deshacer
    function conDeshacer(mensaje, accion) {
        const copia = JSON.stringify(estado);
        accion();
        guardar();
        render();
        toast(mensaje, () => {
            estado = JSON.parse(copia);
            guardar();
            render();
        });
    }

    // ===============
    // PINTAR
    // ===============
    const listaEl = $("#lista");
    let enfocarSuper = null;

    function render() {
        const pendientes = estado.productos.filter(p => !p.comprado).length;
        const comprados = estado.productos.length - pendientes;

        // Resumen
        $("#resumen").textContent = estado.productos.length === 0
            ? "Tu lista está vacía"
            : `${plural(pendientes, "pendiente", "pendientes")} · ${plural(comprados, "en el carro", "en el carro")}`;

        // Chips
        const chips = [`<button class="chip" data-vista="todos" aria-pressed="${estado.vista === "todos"}">Todos <span class="chip__num">${pendientes}</span></button>`];
        for (const s of estado.supers) {
            const n = productosDe(s.id).filter(p => !p.comprado).length;
            chips.push(`<button class="chip" style="--c:${s.color}" data-vista="${s.id}" aria-pressed="${estado.vista === s.id}">
                <span class="chip__punto"></span>${esc(s.nombre)} <span class="chip__num">${n}</span></button>`);
        }
        chips.push(`<button class="chip chip--nuevo" data-accion="nuevo-super">+ Supermercado</button>`);
        $("#chips").innerHTML = chips.join("");

        // Opciones
        $("#ocultar-comprados").checked = estado.ocultarComprados;
        const btnLimpiar = $("#btn-limpiar");
        btnLimpiar.disabled = comprados === 0;
        btnLimpiar.textContent = comprados ? `Quitar comprados (${comprados})` : "Quitar comprados";

        // Tarjetas
        const visibles = estado.vista === "todos" ? estado.supers : estado.supers.filter(s => s.id === estado.vista);
        listaEl.classList.toggle("lista--una", visibles.length === 1);

        if (estado.supers.length === 0) {
            listaEl.innerHTML = `<div class="sin-supers"><p>Aún no tienes supermercados.</p>
                <button class="btn-principal" data-accion="nuevo-super">Añadir supermercado</button></div>`;
        } else {
            listaEl.innerHTML = visibles.map(tarjeta).join("");
        }

        // Historial para autocompletar
        $("#historial").innerHTML = estado.historial.map(n => `<option value="${esc(n)}">`).join("");

        if (enfocarSuper) {
            const input = listaEl.querySelector(`[data-super="${enfocarSuper}"] .anadir input`);
            if (input) input.focus();
            enfocarSuper = null;
        }
    }

    function tarjeta(s) {
        const todos = productosDe(s.id);
        const pendientes = todos.filter(p => !p.comprado);
        const comprados = todos.filter(p => p.comprado);
        const mostrar = estado.ocultarComprados ? pendientes : [...pendientes, ...comprados];
        const total = pendientes.reduce((t, p) => t + (p.precio || 0) * p.cantidad, 0);

        let info = pendientes.length ? plural(pendientes.length, "pendiente", "pendientes") : (todos.length ? "¡Todo listo!" : "");
        if (total > 0) info += ` · ${euros.format(total)}`;

        let vacio = "";
        if (todos.length === 0) vacio = `<p class="vacio">Nada por aquí todavía.</p>`;
        else if (mostrar.length === 0) vacio = `<p class="vacio">Todo comprado ✓</p>`;

        return `<section class="super" style="--c:${s.color}" data-super="${s.id}">
            <header class="super__cab">
                <h2>${esc(s.nombre)}</h2>
                <span class="super__info">${info}</span>
                <button class="btn-icono" data-accion="editar-super" aria-label="Editar ${esc(s.nombre)}" title="Editar supermercado">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"/></svg>
                </button>
            </header>
            ${mostrar.length ? `<ul class="productos">${mostrar.map(fila).join("")}</ul>` : vacio}
            <form class="anadir" autocomplete="off">
                <input name="texto" list="historial" placeholder="Añadir a ${esc(s.nombre)}… (ej. 2 leche)"
                    aria-label="Añadir producto a ${esc(s.nombre)}" enterkeyhint="done" maxlength="80">
                <button type="submit" aria-label="Añadir">
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
                </button>
            </form>
        </section>`;
    }

    function fila(p) {
        const meta = [];
        if (p.nota) meta.push(esc(p.nota));
        if (p.precio) meta.push(p.cantidad !== 1 ? `${euros.format(p.precio)}/ud · ${euros.format(p.precio * p.cantidad)}` : euros.format(p.precio));

        return `<li class="producto${p.comprado ? " hecho" : ""}" data-id="${p.id}">
            <label class="check" title="${p.comprado ? "Desmarcar" : "Marcar como comprado"}">
                <input type="checkbox" data-accion="marcar" ${p.comprado ? "checked" : ""} aria-label="${esc(p.nombre)}">
                <span></span>
            </label>
            <button class="producto__cuerpo" data-accion="editar-producto" title="Editar">
                <span class="producto__nombre">${esc(p.nombre)}</span>
                ${meta.length ? `<span class="producto__meta">${meta.join(" · ")}</span>` : ""}
            </button>
            ${p.cantidad !== 1 ? `<span class="cantidad">×${fmtNum(p.cantidad)}</span>` : ""}
            <button class="btn-icono btn-borrar" data-accion="borrar" aria-label="Borrar ${esc(p.nombre)}" title="Borrar">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
            </button>
        </li>`;
    }

    // ===============
    // ACCIONES
    // ===============
    function anadirProducto(superId, texto) {
        const { nombre, cantidad } = interpretar(texto);
        if (!nombre) return;

        // Si ya está pendiente en ese súper, sumamos cantidad
        const existente = estado.productos.find(p => p.superId === superId && !p.comprado && p.nombre.toLowerCase() === nombre.toLowerCase());
        if (existente) {
            existente.cantidad += cantidad;
            toast(`${existente.nombre}: ahora ×${fmtNum(existente.cantidad)}`);
        } else {
            estado.productos.push({ id: uid(), superId, nombre, cantidad, precio: null, nota: "", comprado: false });
        }
        recordar(nombre);
        enfocarSuper = superId;
        guardar();
        render();
    }

    // Clicks
    document.addEventListener("click", e => {
        const vista = e.target.closest("[data-vista]");
        if (vista) {
            estado.vista = vista.dataset.vista;
            guardar();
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
        if (accion === "borrar") {
            const p = estado.productos.find(x => x.id === li.dataset.id);
            conDeshacer(`"${p.nombre}" borrado`, () => {
                estado.productos = estado.productos.filter(x => x.id !== p.id);
            });
        }
    });

    // Marcar como comprado
    listaEl.addEventListener("change", e => {
        if (e.target.dataset.accion !== "marcar") return;
        const p = estado.productos.find(x => x.id === e.target.closest("[data-id]").dataset.id);
        p.comprado = e.target.checked;
        guardar();
        render();
    });

    // Añadir producto
    listaEl.addEventListener("submit", e => {
        e.preventDefault();
        const form = e.target;
        const texto = form.texto.value.trim();
        if (!texto) return;
        anadirProducto(form.closest("[data-super]").dataset.super, texto);
    });

    $("#ocultar-comprados").addEventListener("change", e => {
        estado.ocultarComprados = e.target.checked;
        guardar();
        render();
    });

    $("#btn-limpiar").addEventListener("click", () => {
        const visibles = estado.vista === "todos" ? null : estado.vista;
        const quitar = p => p.comprado && (!visibles || p.superId === visibles);
        const n = estado.productos.filter(quitar).length;
        if (!n) return toast("No hay productos comprados aquí");
        conDeshacer(`${plural(n, "producto quitado", "productos quitados")}`, () => {
            estado.productos = estado.productos.filter(p => !quitar(p));
        });
    });

    // ===============
    // COMPARTIR
    // ===============
    $("#btn-compartir").addEventListener("click", async () => {
        const supers = estado.vista === "todos" ? estado.supers : estado.supers.filter(s => s.id === estado.vista);
        const lineas = ["🛒 Lista de la compra"];
        for (const s of supers) {
            const ps = productosDe(s.id).filter(p => !p.comprado);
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
        superEditando = s;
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
        if (superEditando) {
            superEditando.nombre = nombre;
            superEditando.color = color;
        } else {
            const nuevo = { id: uid(), nombre, color };
            estado.supers.push(nuevo);
            if (estado.vista !== "todos") estado.vista = nuevo.id;
            enfocarSuper = nuevo.id;
        }
        dlgSuper.close();
        guardar();
        render();
    });

    $("#btn-borrar-super").addEventListener("click", () => {
        const s = superEditando;
        const n = productosDe(s.id).length;
        if (n && !confirm(`¿Eliminar ${s.nombre} y sus ${plural(n, "producto", "productos")}?`)) return;
        dlgSuper.close();
        conDeshacer(`${s.nombre} eliminado`, () => {
            estado.supers = estado.supers.filter(x => x.id !== s.id);
            estado.productos = estado.productos.filter(p => p.superId !== s.id);
            if (estado.vista === s.id) estado.vista = "todos";
        });
    });

    // ===============
    // DIÁLOGO PRODUCTO
    // ===============
    const dlgProducto = $("#dlg-producto");
    const formProducto = $("#form-producto");
    let productoEditando = null;

    function abrirProducto(p) {
        productoEditando = p;
        formProducto.nombre.value = p.nombre;
        formProducto.cantidad.value = p.cantidad;
        formProducto.precio.value = p.precio ?? "";
        formProducto.nota.value = p.nota || "";
        $("#select-super").innerHTML = estado.supers.map(s =>
            `<option value="${s.id}" ${s.id === p.superId ? "selected" : ""}>${esc(s.nombre)}</option>`).join("");
        dlgProducto.showModal();
    }

    formProducto.addEventListener("submit", e => {
        e.preventDefault();
        const p = productoEditando;
        const nombre = capitalizar(formProducto.nombre.value.trim());
        if (!nombre) return;
        const cantidad = parseFloat(formProducto.cantidad.value);
        const precio = parseFloat(formProducto.precio.value);
        p.nombre = nombre;
        p.cantidad = cantidad > 0 ? cantidad : 1;
        p.precio = precio > 0 ? precio : null;
        p.nota = formProducto.nota.value.trim();
        if (p.superId !== formProducto.super.value) {
            p.superId = formProducto.super.value;
            toast(`${p.nombre} movido a ${superPorId(p.superId).nombre}`);
        }
        recordar(nombre);
        dlgProducto.close();
        guardar();
        render();
    });

    $("#btn-borrar-producto").addEventListener("click", () => {
        const p = productoEditando;
        dlgProducto.close();
        conDeshacer(`"${p.nombre}" borrado`, () => {
            estado.productos = estado.productos.filter(x => x.id !== p.id);
        });
    });

    // Botones "Cancelar" y clic fuera del diálogo
    for (const dlg of [dlgSuper, dlgProducto]) {
        dlg.querySelector("[data-cerrar]").addEventListener("click", () => dlg.close());
        dlg.addEventListener("click", e => {
            if (e.target === dlg) dlg.close();
        });
    }

    render();
})();
