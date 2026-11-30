# Calendario de Adviento de Lucía 🎄

Web con 24 casillas que se abren una cada día del 1 al 24 de diciembre (00:00, hora de Madrid).
La fecha la comprueba el servidor: cambiar la hora del móvil o mirar el código no desvela nada,
porque el contenido de una casilla no se envía hasta que llega su día.

## Editar los regalos
Todo está en `regalos.json`:

- `regalos`: cada regalo con su nombre corto (`"tabaco"`, `"cine"`…), su emoji, título y frase.
  La frase admite saltos de línea con `\n`.
- `orden`: lista de 24 nombres. La primera posición es el 1 de diciembre, la segunda el 2…
  Para reorganizar basta con mover los nombres de sitio.

Para comprobar que el orden está bien (24 regalos, sin repetidos ni nombres que no existan):

```
node server.js --comprobar
```

Cada cambio subido a la rama se despliega solo en Render.

## Modo prueba
Con la variable `DESBLOQUEAR_TODO=1` en Render, todas las casillas se abren para cualquiera
(útil mientras se prepara el contenido). Para activar el bloqueo por fecha, bórrala o ponla a `0`.
Con `DESBLOQUEAR_HASTA=2026-12-01T00:00:00+01:00` todo queda abierto solo hasta ese momento y luego se bloquea solo.

`/?preview=CLAVE` abre todas las casillas (la clave está en la variable `PREVIEW_KEY` de Render).
`/?preview=CLAVE&dia=10` simula que es 10 de diciembre. En modo prueba no se guarda nada.

## En local
```
PREVIEW_KEY=prueba npm start   # http://localhost:3000
```
