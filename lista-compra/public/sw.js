// Abre la web al momento aunque el servidor gratis de Render esté dormido (tarda ~1 min en despertar):
// la página sale de la caché del móvil y se actualiza por detrás. La lista (/api) nunca se guarda aquí.
const CACHE = "lista-compra-__VERSION__"; // el servidor pone aquí la versión de cada despliegue
const BASE = ["/", "/styles.css", "/app.js", "/ops.js", "/icon.svg", "/manifest.webmanifest"];

self.addEventListener("install", e => {
    e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
    e.waitUntil(caches.keys()
        .then(claves => Promise.all(claves.filter(k => k !== CACHE).map(k => caches.delete(k))))
        .then(() => self.clients.claim()));
});

self.addEventListener("fetch", e => {
    const url = new URL(e.request.url);
    if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.startsWith("/api/")) return;
    const clave = e.request.mode === "navigate" ? "/" : url.pathname;
    e.respondWith(caches.open(CACHE).then(async cache => {
        const guardada = await cache.match(clave);
        const red = fetch(e.request).then(r => {
            if (r.ok) cache.put(clave, r.clone());
            return r;
        });
        if (guardada) {
            e.waitUntil(red.catch(() => {}));
            return guardada;
        }
        return red;
    }));
});
