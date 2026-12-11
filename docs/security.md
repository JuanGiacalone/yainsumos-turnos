# Seguridad — YaInsumos Turnos

La app está detrás de **Cloudflare** (anti-abuso de borde). Además, el código implementa defensa en profundidad. Este documento resume qué está aplicado y qué queda como tarea operativa en Google/Cloudflare.

## Implementado en el código

| Control | Dónde |
|---|---|
| CORS por allowlist (`ALLOWED_ORIGINS`; localhost solo fuera de producción) | `server/app.js` |
| Headers de API: `nosniff`, `Referrer-Policy`, `Cache-Control: no-store`; sin `X-Powered-By` | `server/app.js` |
| Headers + CSP estricta en Vercel (`frame-ancestors 'none'`, `default-src 'self'`, estilos inline solo para StyleX/Astryx) | `vercel.json` |
| Rate-limit por IP: 10 reservas/min y 120 consultas de disponibilidad/min (429 con mensaje en español) | `server/app.js` |
| Honeypot anti-bots: campo oculto; si viene lleno se responde éxito falso y no se crea turno | `src/App.jsx` + `server/app.js` |
| Validación con topes: nombre ≤ 80, dirección ≤ 200, detalle ≤ 500, sin caracteres de control | `server/app.js` |
| Body JSON máximo 16 KB | `server/app.js` |
| Cache de disponibilidad 30 s (menos consultas a Google; se invalida al reservar) | `server/app.js` |
| Re-chequeo de ocupación antes de crear el evento | `server/app.js` |
| Logs sin datos personales (solo evento, fecha/hora e ID); errores de Google recortados | `server/app.js` |
| `/api/health` mínimo (solo `ok` y `mode`) | `server/app.js` |
| Aviso de uso de datos en el formulario | `src/App.jsx` |
| `bun audit` limpio, `bun.lock` commiteado, `trustedDependencies` acotado a los paquetes de Astryx | `package.json` |

> Limitación conocida: el rate-limit en memoria es por instancia serverless. Frena ráfagas y scripts simples; el límite fuerte sigue siendo Cloudflare (ver abajo).

## Tareas operativas (una sola vez, fuera del código)

### Google Calendar — bajar el privilegio de la cuenta de servicio
1. Crear un calendario dedicado **"YaInsumos Turnos"** (no usar el `primary` personal: evita filtrar ocupaciones privadas por el endpoint de disponibilidad).
2. Compartir **ese** calendario con la cuenta de servicio usando **"Hacer cambios en los eventos"** en vez de *"Hacer cambios y administrar el uso compartido"*, y quitarle el acceso al calendario viejo.
3. Probar en staging: disponibilidad + alta de un turno deben seguir funcionando.
4. Poner ese calendario en `GOOGLE_CALENDAR_ID` (local y Vercel).

Con el permiso anterior, una clave filtrada permitiría re-compartir el calendario a cuentas externas. Con "hacer cambios en los eventos" el daño queda acotado a ese calendario.

### Cloudflare — reglas sugeridas de borde
- **Rate limiting** sobre `POST /api/bookings`: 10 req/min por IP (coincide con el límite de la app).
- **Bot Fight Mode** activado para el sitio.
- **Managed Challenge** para requests con User-Agent vacío o conocido de scripts, solo en `/api/*`.
- Siempre HTTPS forzado y HSTS (lo aplica el borde).

### Higiene de credenciales
- Cuentas humanas con el mínimo rol en Google Cloud y Vercel, con MFA.
- Rotar `GOOGLE_PRIVATE_KEY` ante cualquier baja de personal con acceso, o sospecha de filtración (Google Cloud → Cuentas de servicio → Claves → borrar y recrear).
- Nunca compartir el JSON de la cuenta de servicio ni capturas del panel de variables.

## Pendiente a futuro (estructural)

- **Fuente de verdad en DB** (Postgres/Supabase): constraint único por `(fecha, horario)` para cerrar la condición de carrera, límite de reservas por teléfono/IP, auditoría y supresión de datos personales por pedido del titular (Ley 25.326). Calendar quedaría como copia sincronizada.
- **Confirmación de titularidad del WhatsApp** (OTP vía WhatsApp Business API) o flujo "pendiente → confirmado" con link firmado.
- **Cloudflare Turnstile** como CAPTCHA invisible si el abuso persiste pese a Cloudflare + honeypot.
