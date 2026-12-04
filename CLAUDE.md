# CLAUDE.md · Coffee WOW · Registro de socios

Lee **README.md** completo antes de actuar. La sección 13 tiene las instrucciones de despliegue para ti.

## Resumen
- App de una sola página: `public/index.html` (formulario + candado + dashboard de staff, con descarga de la ficha en PDF).
- `public/vendor/pdfjs/`: pdf.js 6.5.438 (Mozilla, Apache-2.0), única librería, servida por la app. Convierte certificaciones PDF en imagen para la ficha PDF. No borrar ni mover: el Dockerfile la copia con `public/`.
- Servidor `server.js`: Node 20, **sin dependencias npm**. Guarda en `data/registros.jsonl` y `data/certificaciones/`.
- Producción: `docker compose up -d --build` (app + Caddy con HTTPS) en un VPS de Hostinger con Ubuntu.
- Configuración en `.env`: `DOMAIN`, `ADMIN_PASSWORD_HASH` y `SESSION_HOURS`.

## Tarea típica
Publicar en Hostinger: pide la IP del VPS, el usuario SSH y el dominio. Después sigue README §9 y verifica con §10.

## No hacer
- Subir `.env` a git, ni mostrar su contenido.
- `docker compose down -v` o borrar el volumen `registros` (contiene los datos de los socios).
- Agregar base de datos, framework o dependencias npm.
- Cambiar los textos de negocio (niveles, 1 a 5 unidades, "participación/utilidades", sin "inversión") sin aprobación.
- Cambiar la contraseña o el hash sin que el usuario lo pida.
