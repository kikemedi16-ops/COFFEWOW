# Coffee WOW · Registro de socios

Aplicación web de una sola página para vincular nuevos socios de **Coffee WOW** (Club WOW · robótica barista).
El socio llena la ficha y adjunta su certificación bancaria. El staff consulta los registros desde un panel
protegido con contraseña, dentro de la misma página.

Este documento explica el contexto, la arquitectura, el funcionamiento y **el paso a paso para publicarla en un
VPS de Hostinger con Ubuntu y Docker, usando un dominio propio**. Está escrito para que una persona o un agente
(Claude Code en Cursor) pueda hacer el despliegue sin más información.

---

## Índice
1. [Contexto del negocio](#1-contexto-del-negocio)
2. [Qué hace la aplicación](#2-qué-hace-la-aplicación)
3. [Arquitectura](#3-arquitectura)
4. [Estructura de archivos](#4-estructura-de-archivos)
5. [Datos: qué se guarda y dónde](#5-datos-qué-se-guarda-y-dónde)
6. [API del servidor](#6-api-del-servidor)
7. [Seguridad](#7-seguridad)
8. [Variables de entorno](#8-variables-de-entorno)
9. [Despliegue en Hostinger (Ubuntu + Docker + dominio)](#9-despliegue-en-hostinger-ubuntu--docker--dominio)
10. [Verificación después de publicar](#10-verificación-después-de-publicar)
11. [Operación diaria](#11-operación-diaria)
12. [Solución de problemas](#12-solución-de-problemas)
13. [Instrucciones para el agente (Claude Code en Cursor)](#13-instrucciones-para-el-agente-claude-code-en-cursor)

---

## 1. Contexto del negocio

- **Marca:** Coffee WOW · "Club WOW · Robótica barista". Primer robot barista de Colombia.
- **Empresas (pie de página):** Kairos Tech Group S.A.S. · Impulsa Technology S.A.S. · JM Capital Strategy S.A.S.
- **Objetivo:** capturar los datos de los nuevos socios (leads ya cerrados por un asesor comercial): datos personales,
  la cuenta bancaria donde recibirán su participación en las utilidades, la certificación bancaria y los detalles
  de su vinculación.
- **Reglas de comunicación aplicadas en los textos** (no cambiarlas sin aprobación del negocio):
  - No usar "inversión", "inversionista", "rentabilidad" ni "rendimientos". Se habla de **participación,
    participante y utilidades**.
  - Los pagos dependen de las utilidades de cada periodo: **"Cifras estimadas; sin garantía de utilidades."**
  - **Niveles vigentes del Club WOW:** Miembro WOW (gratis) · Pionero (USD 300) · Fundador VIP (desde USD 1.000) ·
    Aliado WOW (USD 150, fuerza comercial).
  - La **membresía del club** y el **contrato de participación** se muestran como bloques separados (vertientes
    legales distintas).
  - **Unidades WOW:** de 1 a 5 por persona, con un máximo de 19 participantes por máquina.
- **Diseño:** premium, confiable y tecnológico. Negro y café oscuro dominantes, dorado como acento, sin rojo.
  Tipografías Unbounded (títulos) y Manrope (texto).

## 2. Qué hace la aplicación

### Para el socio (público)
Ficha en 6 pasos, con barra de progreso:

| Paso | Contenido |
|---|---|
| 1 · Datos | Nombre, tipo y número de documento, nacimiento, celular, correo, ciudad, dirección |
| 2 · Banco | Titular, documento del titular, banco, tipo de cuenta, número de cuenta y su confirmación |
| 3 · Soporte | Certificación bancaria: **solo PDF, PNG, JPG o JPEG** de hasta 10 MB, con arrastrar y soltar. Cualquier otro tipo se rechaza en el formulario y en el servidor |
| 4 · Socio | A) Nivel de membresía Club WOW · B) Unidades WOW (1 a 5) · fecha de vinculación · asesor |
| 5 · Notas | Observaciones libres (hasta 1.200 caracteres) |
| 6 · Firma | Autorización de datos (Ley 1581 de 2012) y declaración de veracidad |

- **Si el registro se guarda:** muestra "¡Bienvenido al Club WOW!".
- **Si no se puede enviar:** muestra "Ya casi terminas", con un resumen para copiar y enviar al asesor.

### Para el staff (administración)
- Un **candado discreto arriba a la izquierda** del encabezado abre el acceso de administración.
- Con la contraseña correcta, el formulario se oculta y aparece el **dashboard de registros**:
  - indicadores: total de registros, registros de hoy, unidades WOW, desglose de los 4 tipos de membresía (conteo, % y barra; tocar un tipo filtra la tabla) y último registro;
  - búsqueda (nombre, documento, correo, celular, asesor) y filtro por membresía;
  - tabla: Fecha · Socio · Contacto · Banco y cuenta · Membresía · Unidades · Certificación · Observaciones;
  - ficha completa de cada socio (clic en la fila), apertura de su certificación y botón **Descargar PDF**: genera en el navegador la ficha con el mismo formato y agrega la certificación como foto en un anexo (PNG/JPG directo; si es PDF, sus primeras 3 páginas se convierten en imagen con pdf.js). Si el PDF está protegido con contraseña, se desbloquea automáticamente probando el número de documento del socio (tal cual, solo dígitos y sin dígito de verificación) y el documento del titular; si ninguno funciona, la ficha sale sin anexo y lo indica;
  - **Eliminar registro**: ícono de papelera en cada fila y botón en la ficha. Pide confirmación y borra de forma definitiva los datos y la certificación (el servidor deja constancia en el log: `[eliminado] id`);
  - **Descargar CSV** (separado por `;`, con BOM, abre directo en Excel);
  - "Ver formulario" y "Cerrar sesión".
- La página pública no contiene datos ni la contraseña: todo llega del servidor después de validar la sesión.

## 3. Arquitectura

```
                Internet (HTTPS 443 / HTTP 80 → redirige a HTTPS)
                                   │
                    ┌──────────────▼──────────────┐
                    │  caddy (contenedor)         │  Certificado Let's Encrypt automático
                    │  Caddyfile → reverse proxy  │  HSTS · gzip · límite de 16 MB
                    └──────────────┬──────────────┘
                                   │ red interna de Docker (app:3000)
                    ┌──────────────▼──────────────┐
                    │  app (contenedor Node 20)   │  server.js, sin dependencias npm
                    │  · sirve public/index.html  │
                    │  · API /api/registro        │
                    │  · API /api/admin/*         │
                    └──────────────┬──────────────┘
                                   │
                    ┌──────────────▼──────────────┐
                    │  volumen Docker "registros" │  /app/data
                    │  · registros.jsonl          │  (persiste entre despliegues)
                    │  · certificaciones/*.pdf|jpg|png
                    └─────────────────────────────┘
```

- **Frontend:** un solo archivo HTML con CSS y JavaScript embebidos (`public/index.html`). No hay framework ni paso de build. Única librería: **pdf.js 6.5.438** (Mozilla, Apache-2.0) en `public/vendor/pdfjs/`, servida por la propia app; solo la carga el panel para convertir certificaciones PDF en imagen dentro de la ficha PDF.
- **Backend:** `server.js` usa solo módulos nativos de Node (`http`, `fs`, `crypto`). No hay `npm install`.
- **Persistencia:** archivos en disco, a propósito (el negocio pidió no montar una base de datos).
  Es suficiente para cientos o pocos miles de registros.
- **Sesiones:** en memoria del proceso. Si el contenedor se reinicia, el staff vuelve a iniciar sesión (los datos no se pierden).
- **HTTPS:** lo gestiona Caddy. Si el VPS ya tiene otro proxy en los puertos 80/443, se usa `docker-compose.sin-caddy.yml` (ver 9.6).

### Flujo de un registro
1. El navegador valida los campos y convierte la certificación a base64.
2. `POST /api/registro` envía un JSON con los datos y el archivo.
3. El servidor vuelve a validar todo (listas cerradas, formatos, 1 a 5 unidades) y verifica que el archivo sea realmente PDF, PNG o JPG/JPEG mirando sus primeros bytes, y que la extensión del nombre coincida con ese contenido.
4. Guarda el archivo en `data/certificaciones/<id>.<ext>` y agrega una línea a `data/registros.jsonl`.
5. Responde `201` y el navegador muestra la pantalla de bienvenida.

### Flujo del panel
1. Candado → `POST /api/admin/login` con la contraseña.
2. El servidor compara contra `ADMIN_PASSWORD_HASH` (PBKDF2) y crea una sesión: cookie `wow_admin`, `HttpOnly`, `Secure`, `SameSite=Strict`.
3. El panel pide `GET /api/admin/registros` y abre las certificaciones con `GET /api/admin/cert/<id>`.
4. "Cerrar sesión" → `POST /api/admin/logout` invalida la sesión en el servidor.

## 4. Estructura de archivos

```
coffeewow-registro/
├── public/
│   ├── index.html               Formulario + candado + dashboard (todo en una página)
│   └── vendor/pdfjs/            pdf.js (Mozilla): convierte certificaciones PDF en imagen para la ficha PDF
├── scripts/
│   └── hash-password.js         Genera el hash para ADMIN_PASSWORD_HASH
├── server.js                    Servidor HTTP + API + almacenamiento
├── package.json                 Metadatos; "npm start" → node server.js (no tiene dependencias)
├── Dockerfile                   Imagen node:20-alpine, usuario sin privilegios, healthcheck
├── docker-compose.yml           Producción: app + Caddy (HTTPS automático)
├── docker-compose.sin-caddy.yml Alternativa: solo la app en el puerto 3000
├── Caddyfile                    Dominio → app:3000
├── .env                         PRIVADO. Dominio + hash de la contraseña. No va a git
├── .env.example                 Plantilla del .env
├── .gitignore                   Excluye .env y data/
├── .dockerignore                Excluye .env, data/ y docs de la imagen
├── CLAUDE.md                    Instrucciones cortas para el agente
└── README.md                    Este documento
```

## 5. Datos: qué se guarda y dónde

Dentro del contenedor, en `/app/data`, que es el volumen Docker `registros`:

```
/app/data/
├── registros.jsonl              Una línea JSON por registro (solo se agregan líneas)
└── certificaciones/
    └── 1796399993000-a1b2c3d4.pdf
```

Ejemplo de una línea de `registros.jsonl` (datos ficticios):

```json
{"id":"1796399993000-a1b2c3d4","ts":1796399993000,"creado":"4/12/2026, 10:59:53 a. m.",
 "nombre":"Nombre Apellido","tipoDoc":"Cédula de ciudadanía","numDoc":"1000000001","nacimiento":"1990-05-10",
 "celular":"300 000 0000","correo":"socio@ejemplo.com","ciudad":"Medellín","direccion":"Calle 1 # 2-3",
 "titular":"Nombre Apellido","docTitular":"1000000001","banco":"Bancolombia","tipoCuenta":"Ahorros",
 "cuenta":"12345678901","tipoSocio":"Pionero","fechaVinc":"2026-12-04","asesor":"Asesor","obs":"",
 "unidades":2,"certNombre":"certificacion.pdf","certArchivo":"1796399993000-a1b2c3d4.pdf","certTipo":"application/pdf"}
```

- `creado` usa la hora de Colombia (America/Bogota).
- `tipoSocio` guarda el **nivel de membresía**.
- Los datos son sensibles (identidad y cuentas bancarias): ver la sección 7.

## 6. API del servidor

| Método | Ruta | Acceso | Descripción |
|---|---|---|---|
| GET | `/` | público | Formulario (`public/index.html`) |
| GET | `/vendor/pdfjs/pdf.min.mjs`, `/vendor/pdfjs/pdf.worker.min.mjs` | público | pdf.js (solo estos dos archivos). Lo usa el panel al descargar la ficha |
| GET | `/api/salud` | público | `{"ok":true}`. Lo usa el healthcheck de Docker |
| POST | `/api/registro` | público | Guarda un registro. `201` si queda guardado · `422` con `campos` inválidos · `429` si hay demasiados envíos |
| POST | `/api/admin/login` | público | `{"password":"..."}` → cookie de sesión · `401` si es incorrecta · `429` tras 5 fallos |
| POST | `/api/admin/logout` | sesión | Cierra la sesión |
| GET | `/api/admin/registros` | sesión | Lista de todos los registros (JSON) |
| GET | `/api/admin/cert/:id` | sesión | Archivo de la certificación |
| DELETE | `/api/admin/registros/:id` | sesión | Elimina el registro y su certificación (definitivo) · `404` si no existe |

Cualquier otra ruta responde `404`: el servidor no expone `server.js`, `.env` ni `data/`.

## 7. Seguridad

- **Contraseña:** solo se valida en el servidor, contra un hash **PBKDF2-SHA256 con 210.000 iteraciones y sal aleatoria**.
  Ni la contraseña ni su hash están en la página pública. El hash vive solo en `.env`.
- **Sesión:** token aleatorio de 256 bits en una cookie `HttpOnly` + `Secure` + `SameSite=Strict`. Vence en 8 horas
  (configurable) o al cerrar sesión.
- **Fuerza bruta:** 5 intentos fallidos de acceso cada 15 minutos por IP; 20 registros por hora por IP.
- **Validación en servidor:** todos los campos, listas cerradas (documento, banco, tipo de cuenta, membresía) y unidades de 1 a 5.
- **Archivos:** solo `.pdf`, `.png`, `.jpg` o `.jpeg`; se verifica el tipo real por contenido y que coincida con la extensión, máximo 10 MB, con nombre interno generado
  por el servidor (sin riesgo de salir de la carpeta).
- **Antispam:** campo trampa invisible; si viene lleno, el registro se descarta en silencio.
- **Cabeceras:** Content-Security-Policy, X-Frame-Options DENY, nosniff, Referrer-Policy no-referrer y HSTS (vía Caddy).
- **Contenedor:** corre como usuario `node` (sin root). Los archivos de datos se crean con permisos `600`.
- **Pendiente de negocio:** publicar la política de tratamiento de datos (Ley 1581) y enlazarla desde el paso 6.

## 8. Variables de entorno

Archivo `.env` en la raíz del proyecto, **en el servidor**:

| Variable | Obligatoria | Descripción |
|---|---|---|
| `DOMAIN` | sí | Dominio o subdominio sin `https://`. Ej.: `registro.midominio.com` o `midominio.com` |
| `ADMIN_PASSWORD_HASH` | sí | Hash de la contraseña del panel. Formato `pbkdf2_sha256:iteraciones:sal:hash` |
| `SESSION_HOURS` | no | Duración de la sesión del panel (por defecto 8) |

`docker-compose.yml` fija además `COOKIE_SECURE=true` y `TRUST_PROXY=true` (necesarias detrás de Caddy).

> El `.env` incluido **ya trae el hash de la contraseña definida por el negocio**. Solo hay que poner el `DOMAIN` real.
> El hash usa `:` como separador (no `$`) para que Docker Compose no lo interprete como variable.

## 9. Despliegue en Hostinger (Ubuntu + Docker + dominio)

### Requisitos
- Un **VPS de Hostinger** con Ubuntu 22.04 o 24.04. La plantilla "Ubuntu 24.04 with Docker" ya trae Docker.
- El **dominio comprado** (en Hostinger o en otro registrador).
- Acceso SSH al VPS: IP y usuario `root` (o un usuario con sudo). Están en hPanel → VPS → *Acceso SSH*.

### 9.1 Apuntar el dominio al VPS (DNS)
En hPanel → **Dominios → (tu dominio) → DNS / Nameservers → Administrar registros DNS**:

| Tipo | Nombre | Apunta a | TTL |
|---|---|---|---|
| A | `registro` *(o `@` para el dominio principal)* | IP del VPS | 300 |

- Si usas el dominio principal (`@`) y también quieres `www`, agrega `A www → IP del VPS` y cambia la primera línea
  del `Caddyfile` a `{$DOMAIN}, www.{$DOMAIN} {`.
- Borra cualquier otro registro A o AAAA con el mismo nombre que apunte a otra IP (por ejemplo, el del hosting web por defecto).
- Para comprobarlo desde tu computador: `nslookup registro.midominio.com` debe devolver la IP del VPS.
  Puede tardar de 5 a 30 minutos.

### 9.2 Preparar el VPS (solo la primera vez)
```bash
ssh root@IP_DEL_VPS
```

Comprueba que Docker esté instalado:
```bash
docker --version && docker compose version
```

Si no lo está, instálalo (script oficial de Docker):
```bash
curl -fsSL https://get.docker.com | sh
```

Abre el firewall de Ubuntu, si está activo:
```bash
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw --force enable
```

En hPanel → VPS → **Firewall**, si tienes reglas activas, permite también los puertos 22, 80 y 443 (TCP).

Revisa que los puertos 80 y 443 estén libres (no debe salir nada):
```bash
ss -ltnp | grep -E ':(80|443)\s'
```
Si están ocupados por otro proxy (Traefik, Nginx, etc.), usa la opción 9.6.

### 9.3 Subir el código al VPS
Elige **una** de estas dos opciones.

**Opción A (recomendada): copia directa desde Cursor con rsync.** Incluye el `.env` y no necesita GitHub.
Desde la terminal de Cursor, dentro de la carpeta `coffeewow-registro`:
```bash
ssh root@IP_DEL_VPS "mkdir -p /opt/coffeewow-registro"
rsync -avz --exclude data/ --exclude .git/ --exclude node_modules/ ./ root@IP_DEL_VPS:/opt/coffeewow-registro/
```

**Opción B: repositorio privado en GitHub.**
```bash
# En Cursor
git init && git add . && git commit -m "Registro de socios Coffee WOW"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/coffeewow-registro.git
git push -u origin main
```
```bash
# En el VPS
git clone https://github.com/TU_USUARIO/coffeewow-registro.git /opt/coffeewow-registro
```
Con la opción B, el `.env` **no viaja** (está en `.gitignore`). Créalo en el VPS con el contenido del `.env` local:
```bash
nano /opt/coffeewow-registro/.env   # pegar, Ctrl+O, Enter, Ctrl+X
chmod 600 /opt/coffeewow-registro/.env
```

### 9.4 Configurar el dominio en `.env`
En el VPS:
```bash
cd /opt/coffeewow-registro
sed -i 's/^DOMAIN=.*/DOMAIN=registro.midominio.com/' .env
cat .env
```
Verifica que `DOMAIN` sea tu dominio real y que `ADMIN_PASSWORD_HASH` empiece por `pbkdf2_sha256:`.

### 9.5 Levantar la aplicación
```bash
cd /opt/coffeewow-registro
docker compose up -d --build
docker compose ps
docker compose logs -f caddy   # espera el mensaje "certificate obtained successfully", luego Ctrl+C
```
Listo: `https://registro.midominio.com`.
Los contenedores tienen `restart: unless-stopped`, así que vuelven a arrancar solos si el VPS se reinicia.

### 9.6 Alternativa: el VPS ya tiene un proxy en 80/443
```bash
docker compose -f docker-compose.sin-caddy.yml up -d --build
```
La app queda en `http://IP_DEL_VPS:3000`. En tu proxy existente, crea un host para el dominio que apunte a
`http://IP_DEL_VPS:3000` (o al contenedor `coffeewow-registro:3000`), con HTTPS activado y un límite de cuerpo de al menos 16 MB.
Como la cookie es `Secure`, el panel solo funciona por HTTPS.

## 10. Verificación después de publicar

```bash
curl -I https://registro.midominio.com                  # 200 y cabecera content-security-policy
curl https://registro.midominio.com/api/salud           # {"ok":true}
curl -o /dev/null -w "%{http_code}\n" https://registro.midominio.com/.env        # 404
curl -o /dev/null -w "%{http_code}\n" https://registro.midominio.com/api/admin/registros   # 401
docker compose ps                                        # app "healthy"
docker compose logs app | grep -i aviso                  # no debe decir que el acceso está deshabilitado
```

**Prueba funcional en el navegador:**
1. Llena la ficha con datos de prueba, adjunta un PDF y envía → "¡Bienvenido al Club WOW!".
2. Candado → contraseña → aparece el registro en el dashboard. Abre la ficha y la certificación.
3. En la ficha, pulsa **Descargar PDF** y abre el archivo. Descarga el CSV. Cierra sesión y verifica que el candado vuelve a pedir la contraseña.
4. Borra el registro de prueba con el ícono de papelera de su fila (pide confirmación).

## 11. Operación diaria

Todos los comandos se ejecutan en el VPS, dentro de `/opt/coffeewow-registro`.

| Tarea | Comando |
|---|---|
| Estado | `docker compose ps` |
| Logs | `docker compose logs -f app` |
| Reiniciar | `docker compose restart app` |
| Detener | `docker compose down` (los datos se conservan) |
| Actualizar tras un cambio | Opción A: repetir el `rsync` de 9.3 · Opción B: `git pull`. Después: `docker compose up -d --build` |

**Respaldo de registros y certificaciones**
```bash
docker cp coffeewow-registro:/app/data ./respaldo-$(date +%F)
tar czf respaldo-$(date +%F).tgz respaldo-$(date +%F)
```
Para traerlo a tu computador:
```bash
scp root@IP_DEL_VPS:/opt/coffeewow-registro/respaldo-*.tgz .
```

**Restaurar un respaldo**
```bash
docker cp ./respaldo-AAAA-MM-DD/. coffeewow-registro:/app/data/
docker compose restart app
```

**Ver los registros en el servidor**
```bash
docker compose exec app cat /app/data/registros.jsonl
```

**Borrar un registro:** desde el panel (papelera en la fila o "Eliminar registro" en la ficha). Es definitivo: si quieres conservar una copia, haz antes el respaldo de arriba o descarga su PDF. Alternativa manual por consola, solo si el panel no está disponible:
```bash
docker compose exec app sh -c "grep -v 'ID_DEL_REGISTRO' /app/data/registros.jsonl > /tmp/r && cat /tmp/r > /app/data/registros.jsonl"
docker compose exec app rm /app/data/certificaciones/ID_DEL_REGISTRO.pdf
```

**Cambiar la contraseña del panel**
```bash
docker compose run --rm app node scripts/hash-password.js "NuevaContraseña"
```
Copia el resultado en `ADMIN_PASSWORD_HASH` del `.env` y aplica el cambio con `docker compose up -d`.

**Cambiar textos o diseño:** edita `public/index.html`, súbelo (9.3) y ejecuta `docker compose up -d --build`.

## 12. Solución de problemas

| Síntoma | Causa probable | Solución |
|---|---|---|
| `docker compose up` dice "Falta DOMAIN" o "Falta ADMIN_PASSWORD_HASH" | No hay `.env` o le falta la variable | Crear o completar `.env` (9.3 y 9.4) |
| El navegador no carga o muestra error de certificado | DNS sin propagar o puertos 80/443 cerrados | `nslookup`, revisar firewall (9.2), `docker compose logs caddy` |
| "address already in use" en 80/443 | Otro servicio usa esos puertos | Detenerlo o usar 9.6 |
| El candado dice "Contraseña incorrecta" con la clave correcta | Hash mal copiado o 5 fallos seguidos | Revisar `.env`, esperar 15 min o reiniciar `app` |
| Los logs dicen "acceso de administración queda deshabilitado" | `ADMIN_PASSWORD_HASH` vacío o con formato inválido | Regenerarlo (sección 11) |
| Al enviar, aparece "Ya casi terminas" | El servidor rechazó el envío o no responde | `docker compose logs app`; revisar el tamaño del archivo (máx. 10 MB) |
| El panel entra pero se sale al recargar | Sitio sin HTTPS (cookie `Secure`) | Usar siempre `https://` |
| Los registros desaparecieron tras actualizar | Se borró el volumen (`docker compose down -v`) | Nunca usar `-v`; restaurar un respaldo |

## 13. Instrucciones para el agente (Claude Code en Cursor)

**Objetivo:** publicar esta carpeta en el VPS de Hostinger con Docker, bajo el dominio del negocio, con HTTPS.

**Datos que debes pedirle al usuario antes de empezar:**
1. IP del VPS y usuario SSH (normalmente `root`), y confirmar que puedes conectarte (`ssh root@IP`).
2. El dominio o subdominio exacto (`DOMAIN`).
3. Si el VPS ya tiene otro proxy ocupando los puertos 80/443 (define si usas 9.5 o 9.6).
4. Si prefiere rsync (opción A) o GitHub (opción B).

**Pasos:** 9.1 → 9.2 → 9.3 → 9.4 → 9.5 (o 9.6) → 10.

**Reglas:**
- No subas `.env` a ningún repositorio. No imprimas su contenido en logs públicos.
- No ejecutes `docker compose down -v` ni borres el volumen `registros`: ahí están los datos de los socios.
- No agregues dependencias npm, base de datos ni framework: la arquitectura es deliberadamente mínima.
- No cambies los textos de negocio (sección 1: niveles, unidades, lenguaje de "participación y utilidades") sin aprobación del usuario.
- No cambies la contraseña ni el hash salvo que el usuario lo pida.
- Si cambias el código, verifica la sintaxis con `node --check server.js` (en el VPS: `docker compose run --rm app node --check server.js`).
- Al terminar, ejecuta la verificación de la sección 10. Luego pide al usuario que haga la prueba funcional en el navegador
  (la contraseña la conoce el usuario; no está escrita en ningún archivo).
- Estado de pruebas: la sintaxis del servidor está verificada con Node 20, pero el flujo completo (guardar, acceso,
  panel y certificación) no se ha ejecutado de punta a punta antes de este despliegue. La prueba funcional de la sección 10 es obligatoria.
