# YaInsumos — Reserva de visita técnica

Web para reservar una visita técnica de 30 minutos con YaInsumos (El Cano 5898, Mar del Plata).
El cliente elige día y horario (lunes a viernes, 10 a 18 hs), deja nombre, WhatsApp, dirección y
motivo, y el turno se crea en Google Calendar. Al final, la página le ofrece avisar por WhatsApp.

Hecha con React 19 + [Astryx](https://astryx.atmeta.com) (`@astryxdesign/core`, tema neutral),
Vite y un backend Express mínimo que guarda las credenciales de Google del lado del servidor.

## Cómo correrla

```bash
bun install
bun run dev        # levanta API (localhost:3001) y web (localhost:5173) a la vez
```

Sin credenciales de Google la app anda en **modo demo**: la disponibilidad es simulada y los
turnos quedan en `data/bookings.json`. Sirve para probar todo el circuito.

Para producción:

```bash
bun run build
bun run start      # sirve la API y el frontend compilado en el puerto 3001 (o $PORT)
```

## Conectar Google Calendar (paso a paso)

Se usa una **cuenta de servicio**: la web reserva en el calendario de YaInsumos sin que nadie
tenga que iniciar sesión.

1. En [Google Cloud Console](https://console.cloud.google.com): creá (o elegí) un proyecto.
2. Habilitá la **API de Google Calendar** ("APIs y servicios" → "Biblioteca" → buscar
   "Google Calendar API" → Habilitar).
3. Creá la cuenta de servicio: "IAM y administración" → "Cuentas de servicio" → Crear.
   Nombre sugerido: `turnos-yainsumos`. No hace falta darle rol en Google Cloud.
4. Adentro de la cuenta de servicio → pestaña **Claves** → Agregar clave → Crear clave nueva →
   **JSON**. Se descarga un archivo: de ahí salen el email (`client_email`) y la clave privada
   (`private_key`). Guardalo bien, no lo subas al repo.
5. Abrí [Calendar](https://calendar.google.com) con la cuenta donde quieren recibir los turnos →
   Configuración del calendario → **"Compartir con personas específicas"** → agregar el email de
   la cuenta de servicio (el `...@...iam.gserviceaccount.com`) con permiso
   **"Hacer cambios y administrar el uso compartido"**.
6. Copiá `.env.example` como `.env` y completá:
   - `GOOGLE_SERVICE_ACCOUNT_EMAIL` = `client_email` del JSON
   - `GOOGLE_PRIVATE_KEY` = `private_key` del JSON, en una sola línea con los `\n` literales
     (el servidor los vuelve a convertir). Ejemplo en `.env.example`.
   - `GOOGLE_CALENDAR_ID` = `primary` si es el calendario principal de esa cuenta; si fuera otro,
     va el ID que se ve en "Configuración del calendario → ID del calendario".
7. Reiniciá con `bun run dev` (o `bun run start`). En `/api/health` debería decir
   `"mode": "google"`.

> Si tuvieran una cuenta de Google Workspace y prefirieran impersona­r (domain-wide delegation)
> queda para una etapa siguiente; con la cuenta de servicio + calendario compartido alcanza y es
> lo más simple de mantener.

## Cómo funciona

- `GET /api/availability?date=YYYY-MM-DD` → slots de 30 min entre 10 y 18 hs. Consulta
  `freebusy` del calendario (o la agenda simulada en modo demo), descarta lo ocupado y lo que
  falta menos de 1 hora. Solo días hábiles, hasta 30 días adelante.
- `POST /api/bookings` → valida el formulario, **vuelve a chequear disponibilidad** (para que dos
  personas no agarren el mismo horario) y crea el evento `Visita técnica — {nombre}` de 30 min,
  con WhatsApp, dirección y motivo en la descripción. Si el horario se ocupó en el medio,
  responde `409` y la web pide elegir otro.
- La pantalla de confirmación arma un link de WhatsApp (`wa.me/5492235188130`) con todo el detalle
  ya escrito, listo para enviar.

## Deploy en Vercel

El repo está listo para Vercel (framework Vite detectado automáticamente):

1. En [vercel.com](https://vercel.com) → "Add New Project" → importar `JuanGiacalone/yainsumos-turnos`.
2. Dejar los valores por defecto (build: `bun run build`, output: `dist`; Vercel detecta `bun.lock` e instala con Bun).
3. En **Environment Variables** cargar las mismas variables del `.env`:
   `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `GOOGLE_CALENDAR_ID`, `GOOGLE_TIMEZONE`.
   Sin ellas, el sitio desplegado queda en modo demo (las reservas no persisten en Vercel:
   el filesystem es de solo lectura).
4. Deploy. Las rutas `/api/*` corren como función serverless (`api/index.js` exporta la misma
   app Express de `server/app.js`; el rewrite está en `vercel.json`).

## Estructura

- `src/App.jsx` — la pantalla (formulario de reserva construido sobre el template `contact-form`
  de Astryx: `Card`, `TextInput`, `TextArea`, `Token`, `Button`, `Banner`, `Badge`).
- `src/main.jsx` — importa reset/Astryx CSS y envuelve todo en `<Theme>` (tema neutral).
- `server/index.js` — API Express: disponibilidad, validación y creación de turnos.
- `server/calendar.js` — cliente de Google Calendar (cuenta de servicio, freebusy + insert).
- `data/bookings.json` — turnos en modo demo (no va al repo).
