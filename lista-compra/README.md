# Lista de la compra

Lista de la compra separada por supermercados, la misma en todos los móviles.
Se entra con un código de 4 cifras (el mismo para todos los que la usen).

- Dos pestañas: **Mis productos** (todo lo que sueles comprar, guardado para siempre con su supermercado)
  y **Para comprar** (la lista de la compra de hoy). En Mis productos se marcan varios y se añaden a la lista
  de golpe; al terminar la compra, lo comprado sale de la lista pero sigue guardado.
- Tocar la foto de un producto la abre en grande.
- Cada supermercado tiene su tarjeta y su color; se pueden añadir, renombrar y borrar.
- Añadir escribiendo `2 leche`, `2x leche` o `huevos x12`. Si ya estaba pendiente, suma la cantidad.
- Marcar como comprado, ocultar los comprados, terminar la compra, deshacer borrados. Buscador en Mis productos.
- **Pega el enlace del producto** (en la caja de añadir o al editarlo) y sale solo el nombre, el precio y la foto,
  como en la web de regalos. Si el enlace es de otro supermercado de la lista, el producto va a ese.
  - Mercadona: nombre, precio, formato y foto (de los datos públicos de su tienda online).
  - Lidl y tiendas con etiquetas de producto en la página: nombre, precio y foto.
  - Carrefour, Día y las que no dejan leer la página (Carrefour tiene una protección de Cloudflare contra
    programas): el nombre sale del enlace. El aviso lleva a la ficha para poner el precio, y la foto se pega
    (mantener pulsada la foto en la web de la tienda → Copiar → «Pegar foto») o se sube. Se guarda en `fotos/`
    de la rama de datos.
- Cada producto puede llevar precio y nota, y moverse a otro supermercado.
- Compartir la lista como texto (WhatsApp, etc.).
- **Funciona sin cobertura**: los cambios se guardan en el móvil y se suben solos al volver la conexión.
  La página abre al momento aunque el servidor gratis de Render esté dormido.

## Cómo guarda los datos

Igual que la web de regalos: Render gratis borra los archivos del servidor cada vez que se duerme,
así que la lista se guarda en `lista.json` dentro de un repositorio **privado** de GitHub, en una rama
propia (`lista-compra-datos`) que no tiene código. Por defecto es el repositorio de los regalos, así
vale el mismo token. El servidor crea la rama él solo la primera vez que guarda.

Este repositorio (el del portfolio) es público: por eso los datos **no** se guardan aquí.

Sin `GITHUB_TOKEN` (en local) guarda en `data/lista.json`.

## Variables de entorno en Render

| Variable | Para qué |
|---|---|
| `GITHUB_TOKEN` | Token *fine-grained* con **Contents: Read and write** en el repositorio de datos (obligatorio). Vale el mismo de `regalos-navidad`. |
| `GITHUB_REPO` | Repositorio de datos. Por defecto `jorgecandan15/regalos-navidad` |
| `GITHUB_BRANCH` | Rama de datos. Por defecto `lista-compra-datos` |
| `APP_SECRET` | Opcional. Clave para firmar las sesiones; si no está, se saca del token (cambiar el token = volver a meter el código). |

## Código olvidado

Borra el campo `"auth"` de `lista.json` en la rama `lista-compra-datos` y reinicia el servicio en Render:
la web pedirá crear un código nuevo.

## En local

```bash
cd lista-compra
npm start
```

Y abrir http://localhost:3000 (no tiene dependencias, basta con Node 20 o más nuevo).
