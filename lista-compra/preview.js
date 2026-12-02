// Lee la página de un producto y saca la foto, el nombre y el precio
// (etiquetas og:, twitter:, JSON-LD de producto). Copiado de la web de regalos y adaptado
// a supermercados: Mercadona se lee de los datos públicos de su tienda online, porque su
// página no lleva nada de eso. Si una tienda no deja leer nada, el nombre sale del enlace.
const dns = require("dns").promises;
const net = require("net");

const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 9000;
// Se presenta como lo que es: un lector de vistas previas de enlaces.
const AGENTS = ["Mozilla/5.0 (compatible; ListaCompra/1.0; vista previa de enlaces)"];

// No dejar que la web pida direcciones internas (localhost, red privada…).
function privateIp(ip) {
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v.startsWith("::ffff:")) return privateIp(v.slice(7));
    return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
  }
  const [a, b] = ip.split(".").map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
async function assertPublic(u) {
  if (!/^https?:$/.test(u.protocol)) throw new Error("bad protocol");
  if (u.port && !["80", "443"].includes(u.port)) throw new Error("bad port");
  const addrs = await dns.lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => privateIp(a.address))) throw new Error("private address");
}

async function fetchHtml(url, agent) {
  let u = new URL(url);
  for (let hop = 0; hop < 5; hop++) {
    await assertPublic(u);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(u, {
        redirect: "manual", signal: ctrl.signal,
        headers: { "User-Agent": agent, Accept: "text/html,application/xhtml+xml", "Accept-Language": "es-ES,es;q=0.9,en;q=0.6" },
      });
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) {
        u = new URL(r.headers.get("location"), u);
        continue;
      }
      if (!r.ok || !/html/i.test(r.headers.get("content-type") || "")) return { html: "", base: u };
      const reader = r.body.getReader();
      const chunks = []; let size = 0;
      while (size < MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); size += value.length;
      }
      reader.cancel().catch(() => {});
      return { html: Buffer.concat(chunks).toString("utf8"), base: u };
    } finally { clearTimeout(t); }
  }
  return { html: "", base: u };
}

const decode = (s) => String(s || "")
  .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'")
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#x2F;/gi, "/").replace(/\\u002F/gi, "/").replace(/\\\//g, "/")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).trim();

function metaContent(html, names) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const name of names) {
    for (const tag of tags) {
      const key = (tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i) || [])[1];
      if (key && key.toLowerCase() === name) {
        const c = (tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i) || [])[1];
        if (c && c.trim()) return decode(c);
      }
    }
  }
  return "";
}

// Tamaños / versiones con su precio: varias ofertas, variantes (hasVariant) o un rango de precios.
function collectOptions(node, baseName, list) {
  const priceOf = (o) => o && (o.price ?? (o.priceSpecification && o.priceSpecification.price));
  const label = (...cands) => {
    for (let c of cands) {
      if (c == null || typeof c === "object") continue;
      c = decode(String(c)).replace(/\s+/g, " ").trim();
      if (baseName && c.toLowerCase().startsWith(baseName.toLowerCase()) && c.length > baseName.length) c = c.slice(baseName.length).replace(/^[\s,–|-]+/, "");
      if (c && c.toLowerCase() !== baseName.toLowerCase()) return c.slice(0, 60);
    }
    return "";
  };
  const add = (lab, price) => { const p = toPrice(price); if (p != null) list.push({ label: lab, precio: p }); };
  for (const o of [].concat(node.offers || [])) {
    if (!o || typeof o !== "object") continue;
    if (/AggregateOffer/i.test([].concat(o["@type"] || []).join())) {
      if (o.offers) for (const s of [].concat(o.offers)) add(label(s.name, s.size, s.sku), priceOf(s));
      else { add("Más barato", o.lowPrice); add("Más caro", o.highPrice); }
    } else add(label(o.name, o.size, node.size, o.sku), priceOf(o));
  }
  for (const v of [].concat(node.hasVariant || [])) {
    if (!v || typeof v !== "object") continue;
    const off = [].concat(v.offers || [])[0];
    add(label(v.size, v.name, v.color, v.sku), priceOf(off));
  }
}

function cleanOptions(list) {
  const seen = new Set(); const out = [];
  for (const o of list || []) {
    const k = o.label.toLowerCase() + "|" + o.precio;
    if (seen.has(k)) continue; seen.add(k); out.push(o);
  }
  // Solo tiene sentido elegir si hay al menos dos precios distintos.
  if (new Set(out.map((o) => o.precio)).size < 2) return [];
  return out.sort((a, b) => a.precio - b.precio).slice(0, 12);
}

function jsonLdProduct(html) {
  const out = {};
  const blocks = html.match(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    const type = [].concat(node["@type"] || []).join(",");
    if (/Product/i.test(type)) {
      if (!out.name && node.name) out.name = String(node.name);
      const img = [].concat(node.image || [])[0];
      if (!out.image && img) out.image = typeof img === "string" ? img : img.url || img.contentUrl;
      const offer = [].concat(node.offers || [])[0];
      const price = offer && (offer.price ?? offer.lowPrice ?? (offer.priceSpecification && offer.priceSpecification.price));
      if (out.price == null && price != null) out.price = price;
      collectOptions(node, out.name || "", (out.options ||= []));
    }
    if (node["@graph"]) visit(node["@graph"]);
  };
  for (const b of blocks) {
    try { visit(JSON.parse(b.replace(/^<script[^>]*>/i, "").replace(/<\/script>$/i, ""))); } catch {}
  }
  return out;
}

function toPrice(v) {
  if (v == null || v === "") return null;
  let s = String(v).replace(/[^\d.,]/g, "");
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  const n = Number(s);
  return Number.isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 100) / 100 : null;
}

function extract(html, base) {
  const ld = jsonLdProduct(html);
  let image = metaContent(html, ["og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src", "image"]) || ld.image || "";
  if (!image) {
    const m = html.match(/data-old-hires\s*=\s*["'](https?:[^"']+)["']/i) || html.match(/"hiRes"\s*:\s*"(https?:[^"]+)"/) ||
      html.match(/id=["']landingImage["'][^>]*\bsrc\s*=\s*["'](https?:[^"']+)["']/i) ||
      html.match(/<link[^>]+rel=["']image_src["'][^>]*href=["']([^"']+)["']/i);
    if (m) image = decode(m[1]);
  }
  let name = ld.name || metaContent(html, ["og:title", "twitter:title"]) || decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  name = decode(name).replace(/\s+/g, " ").replace(/\s*[|·–-]\s*(Amazon|Zara|El Corte Ingl[eé]s|PcComponentes|Decathlon|MediaMarkt|Fnac|Nike|Adidas)[^|]*$/i, "").slice(0, 120);
  if (/^(amazon\.[a-z.]+|robot check|access denied|just a moment|attention required)/i.test(name)) name = "";
  const price = toPrice(metaContent(html, ["product:price:amount", "og:price:amount", "price"]) || ld.price);
  let abs = "";
  if (image) { try { const u = new URL(image, base); if (/^https?:$/.test(u.protocol)) abs = u.href; } catch {} }
  return { imagen: abs, nombre: name, precio: price, opciones: cleanOptions(ld.options) };
}

const Ops = require("./public/ops.js");
const tiendaDe = (u) => Ops.tiendaDeEnlace(u.href);
const nombreDelEnlace = (u) => Ops.nombreDelEnlace(u.href);

// Mercadona: tienda.mercadona.es/product/4241/… → sus datos públicos de producto.
async function mercadona(u) {
  const m = u.pathname.match(/\/product\/(\d+)/);
  if (!m) return null;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`https://tienda.mercadona.es/api/products/${m[1]}/`, {
      signal: ctrl.signal, headers: { "User-Agent": AGENTS[0], Accept: "application/json" },
    });
    if (!r.ok) return null;
    const d = await r.json();
    const pi = d.price_instructions || {};
    const foto = (d.photos && d.photos[0] && (d.photos[0].regular || d.photos[0].zoom)) || d.thumbnail || "";
    let formato = "";
    if (pi.unit_size && pi.size_format) formato = `${String(pi.unit_size).replace(".", ",")} ${pi.size_format}`;
    return {
      imagen: /^https:\/\//.test(foto) ? foto : "",
      nombre: String(d.display_name || "").trim().slice(0, 80),
      precio: toPrice(pi.unit_price),
      formato,
    };
  } catch { return null; } finally { clearTimeout(t); }
}

async function preview(url) {
  const u = new URL(url);
  const tienda = tiendaDe(u);
  const porEnlace = nombreDelEnlace(u);
  if (tienda === "Mercadona") {
    const r = await mercadona(u);
    if (r && r.nombre) return { ...r, tienda };
  }
  const r = await previewGeneral(url);
  return { imagen: r.imagen, nombre: r.nombre || porEnlace, precio: r.precio, formato: "", tienda };
}

async function previewGeneral(url) {
  let best = { imagen: "", nombre: "", precio: null, opciones: [] };
  for (const agent of AGENTS) {
    try {
      const { html, base } = await fetchHtml(url, agent);
      if (!html) continue;
      const r = extract(html, base);
      best = { imagen: best.imagen || r.imagen, nombre: best.nombre || r.nombre, precio: best.precio ?? r.precio, opciones: best.opciones.length ? best.opciones : r.opciones };
      if (best.imagen) break;
    } catch {}
  }
  return best;
}

module.exports = { preview, extract };
