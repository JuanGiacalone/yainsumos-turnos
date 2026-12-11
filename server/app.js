import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { isGoogleConfigured, getBusyIntervals, createCalendarEvent } from './calendar.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, '..');
const dataDir = path.join(rootDir, 'data');
const bookingsFile = path.join(dataDir, 'bookings.json');

// YaInsumos atiende de lunes a viernes de 10 a 18 (El Cano 5898, Mar del Plata)
const OPEN_HOUR = 10;
const CLOSE_HOUR = 18;
const SLOT_MINUTES = 30;
const LEAD_MINUTES = 60; // se reserva con al menos 1 h de anticipación
const MAX_DAYS_AHEAD = 30;
const OFFSET = '-03:00'; // America/Argentina/Buenos_Aires (sin DST)

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Vercel/Cloudflare: req.ip sale del primer X-Forwarded-For

// CORS: solo nuestro propio origen (+ localhost en desarrollo). Sin Origin
// (curl, healthchecks) se permite; el rate-limit cubre el abuso directo.
const allowedOrigins = new Set(
  (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),
);
const isLocalhostOrigin = (o) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o);
app.use(
  cors({
    origin(origin, cb) {
      if (!origin) return cb(null, true);
      if (allowedOrigins.has(origin)) return cb(null, true);
      if (process.env.NODE_ENV !== 'production' && isLocalhostOrigin(origin)) return cb(null, true);
      return cb(null, false);
    },
  }),
);

// Headers de seguridad para las respuestas de la API (los estáticos en Vercel
// reciben además los de vercel.json).
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

app.use(express.json({ limit: '16kb' }));

// Rate-limit en memoria por IP (ventana deslizante). En serverless cada
// instancia tiene su propio contador: alcanza contra ráfagas y scripts
// simples; la protección fuerte de borde la sigue haciendo Cloudflare.
const rateBuckets = new Map();
function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const hits = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  hits.push(now);
  rateBuckets.set(key, hits);
  if (rateBuckets.size > 5000) {
    for (const [k, v] of rateBuckets) if (!v.length || now - v[v.length - 1] > windowMs) rateBuckets.delete(k);
  }
  return hits.length > limit;
}
function rateLimitMiddleware(limit, windowMs, label) {
  return (req, res, next) => {
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    if (rateLimited(`${label}:${ip}`, limit, windowMs)) {
      return res.status(429).json({ error: 'Demasiados intentos seguidos. Esperá un minuto y probá de nuevo.' });
    }
    next();
  };
}

const mode = () => (isGoogleConfigured ? 'google' : 'demo');

// ---------- helpers de fechas (todo en hora local de Argentina, UTC-3) ----------
function parseDateOnly(str) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || '');
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}
const toISODate = (d) => d.toISOString().slice(0, 10);

// "2026-12-11" + "10:30" -> fecha local AR comparables
function slotStartMs(dateStr, timeStr) {
  return Date.parse(`${dateStr}T${timeStr}:00${OFFSET}`);
}
function overlaps(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function validateBookableDate(dateStr) {
  const d = parseDateOnly(dateStr);
  if (!d) return 'La fecha no es válida.';
  const day = d.getUTCDay();
  if (day === 0 || day === 6) return 'Los sábados y domingos no atendemos. Elegí un día de lunes a viernes.';
  // "Hoy" en horario de Argentina (UTC-3): restamos 3 h y leemos la fecha en UTC.
  const todayAR = parseDateOnly(toISODate(new Date(Date.now() - 3 * 3600 * 1000)));
  const diffDays = Math.round((d.getTime() - todayAR.getTime()) / 86400000);
  if (diffDays < 0) return 'Esa fecha ya pasó. Elegí una fecha futura.';
  if (diffDays > MAX_DAYS_AHEAD) return `Podés reservar hasta ${MAX_DAYS_AHEAD} días adelante.`;
  return null;
}

function daySlots(_dateStr) {
  const slots = [];
  for (let h = OPEN_HOUR; h < CLOSE_HOUR; h++) {
    for (const min of [0, 30]) {
      const time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
      slots.push(time);
    }
  }
  return slots;
}

// ---------- modo demo: agenda simulada + reservas guardadas en disco ----------
function readDemoBookings() {
  try {
    return JSON.parse(fs.readFileSync(bookingsFile, 'utf8'));
  } catch {
    return [];
  }
}
function saveDemoBooking(booking) {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const all = readDemoBookings();
    all.push(booking);
    fs.writeFileSync(bookingsFile, JSON.stringify(all, null, 2));
  } catch (err) {
    // En Vercel el filesystem es de solo lectura: el turno demo no persiste,
    // pero no debería tumbar la reserva (en producción se usa Google Calendar).
    console.warn('No se pudo guardar el turno demo:', err.message);
  }
}
// Ocupación simulada y estable por fecha (para probar sin credenciales)
function demoBusySlots(dateStr) {
  const seed = [...dateStr].reduce((a, c) => a + c.charCodeAt(0), 0);
  return daySlots(dateStr).filter((_, i) => (seed * (i + 3)) % 11 === 0 || (seed + i * 7) % 13 === 0);
}

async function getBusyForSlot(dateStr, time) {
  const start = slotStartMs(dateStr, time);
  const end = start + SLOT_MINUTES * 60000;
  if (isGoogleConfigured) {
    const busy = await getBusyIntervals(new Date(start).toISOString(), new Date(end).toISOString());
    return busy.some((b) => overlaps(start, end, Date.parse(b.start), Date.parse(b.end)));
  }
  if (demoBusySlots(dateStr).includes(time)) return true;
  return readDemoBookings().some(
    (b) => b.date === dateStr && b.time === time,
  );
}

async function getAvailability(dateStr) {
  const slots = daySlots(dateStr);
  const dayStart = slotStartMs(dateStr, `${String(OPEN_HOUR).padStart(2, '0')}:00`);
  const dayEnd = slotStartMs(dateStr, `${String(CLOSE_HOUR).padStart(2, '0')}:00`);
  let busy = [];
  if (isGoogleConfigured) {
    busy = await getBusyIntervals(new Date(dayStart).toISOString(), new Date(dayEnd).toISOString());
  } else {
    busy = demoBusySlots(dateStr).map((t) => {
      const s = slotStartMs(dateStr, t);
      return { start: new Date(s).toISOString(), end: new Date(s + SLOT_MINUTES * 60000).toISOString() };
    });
    for (const b of readDemoBookings().filter((x) => x.date === dateStr)) {
      const s = slotStartMs(b.date, b.time);
      busy.push({ start: new Date(s).toISOString(), end: new Date(s + SLOT_MINUTES * 60000).toISOString() });
    }
  }
  const now = Date.now();
  return slots.map((time) => {
    const start = slotStartMs(dateStr, time);
    const end = start + SLOT_MINUTES * 60000;
    const isPast = start <= now + LEAD_MINUTES * 60000;
    const isBusy = busy.some((b) => overlaps(start, end, Date.parse(b.start), Date.parse(b.end)));
    return { time, available: !isPast && !isBusy, reason: isPast ? 'past' : isBusy ? 'busy' : null };
  });
}

// ---------- validación del formulario ----------
const REASONS = [
  'La compu no anda',
  'Red / WiFi',
  'Impresoras e insumos',
  'Mantenimiento / limpieza',
  'Otro',
];
// Texto plano seguro: sin caracteres de control, espacios colapsados.
// Evita inyección de líneas falsas en el evento de calendario / WhatsApp.
const cleanText = (v) =>
  (typeof v === 'string' ? v : '')
    // oxlint-disable-next-line no-control-regex -- intencional: limpiar caracteres de control
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function validateBooking(body) {
  const errors = {};
  const name = cleanText(body?.name);
  const phoneRaw = cleanText(body?.phone);
  const phoneDigits = phoneRaw.replace(/\D/g, '');
  const address = cleanText(body?.address);
  const reason = cleanText(body?.reason);
  const details = cleanText(body?.details);
  if (name.length < 3) errors.name = 'Ingresá tu nombre y apellido.';
  else if (name.length > 80) errors.name = 'El nombre es muy largo (máx. 80 caracteres).';
  if (phoneDigits.length < 10 || phoneDigits.length > 15 || phoneRaw.length > 25)
    errors.phone = 'Ingresá un WhatsApp válido, con código de área (ej.: 223 512 3456).';
  if (address.length < 8) errors.address = 'Ingresá la dirección completa: calle, altura y barrio.';
  else if (address.length > 200) errors.address = 'La dirección es muy larga (máx. 200 caracteres).';
  if (!REASONS.includes(reason)) errors.reason = 'Elegí el motivo de la visita.';
  if (details.length > 500) errors.details = 'El detalle es muy largo (máx. 500 caracteres).';
  const dateError = validateBookableDate(body?.date);
  if (dateError) errors.date = dateError;
  if (!daySlots(body?.date || '2026-01-01').includes(body?.time))
    errors.time = 'Elegí un horario dentro del horario de atención (10 a 18).';
  return { errors, value: { name, phone: phoneRaw, address, reason, details, date: body?.date, time: body?.time } };
}

// ---------- rutas ----------
// Cache corto de disponibilidad: baja las consultas a Google (cuota) y el
// abuso por enumeración. Se invalida al crear un turno para esa fecha.
const availabilityCache = new Map();
const AVAILABILITY_TTL_MS = 30_000;

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode: mode() });
});

app.get('/api/availability', rateLimitMiddleware(120, 60_000, 'avail'), async (req, res) => {
  const date = req.query.date;
  const dateError = validateBookableDate(date);
  if (dateError) return res.status(400).json({ error: dateError });
  const cached = availabilityCache.get(date);
  if (cached && Date.now() - cached.at < AVAILABILITY_TTL_MS) {
    return res.json({ date, mode: mode(), slots: cached.slots });
  }
  try {
    const slots = await getAvailability(date);
    availabilityCache.set(date, { at: Date.now(), slots });
    res.json({ date, mode: mode(), slots });
  } catch (err) {
    console.error('Error consultando Google Calendar:', err?.code || '', String(err?.message || err).slice(0, 200));
    res.status(502).json({ error: 'No pudimos consultar la agenda. Probá de nuevo en un rato o escribinos por WhatsApp.' });
  }
});

app.post('/api/bookings', rateLimitMiddleware(10, 60_000, 'book'), async (req, res) => {
  // Honeypot anti-bots: campo oculto que ningún humano completa. Si viene
  // lleno, respondemos éxito falso y NO creamos ningún turno.
  if (typeof req.body?.website === 'string' && req.body.website.trim() !== '') {
    const { value } = validateBooking(req.body);
    return res.status(201).json({ ok: true, mode: mode(), booking: value, eventId: null, htmlLink: null });
  }
  const { errors, value } = validateBooking(req.body);
  if (Object.keys(errors).length) return res.status(400).json({ error: 'Revisá el formulario.', errors });
  try {
    if (await getBusyForSlot(value.date, value.time)) {
      return res.status(409).json({ error: 'Ese horario justo se ocupó. Elegí otro horario, porfa.' });
    }
    const startMs = slotStartMs(value.date, value.time);
    const startISO = new Date(startMs).toISOString();
    const endISO = new Date(startMs + SLOT_MINUTES * 60000).toISOString();
    let eventId = null;
    let htmlLink = null;
    if (isGoogleConfigured) {
      const ev = await createCalendarEvent({ ...value, startISO, endISO });
      eventId = ev.id;
      htmlLink = ev.htmlLink;
    } else {
      eventId = `demo-${crypto.randomUUID().slice(0, 8)}`;
      saveDemoBooking({ ...value, id: eventId, createdAt: new Date().toISOString() });
    }
    availabilityCache.delete(value.date);
    // Auditoría sin datos personales: nunca nombre/teléfono/dirección.
    console.info(JSON.stringify({ event: 'booking_created', mode: mode(), date: value.date, time: value.time, eventId }));
    res.status(201).json({ ok: true, mode: mode(), booking: value, eventId, htmlLink });
  } catch (err) {
    console.error('Error creando el turno:', err?.code || '', String(err?.message || err).slice(0, 200));
    res.status(502).json({ error: 'No pudimos guardar el turno. Probá de nuevo o escribinos por WhatsApp.' });
  }
});

// La API siempre responde JSON: sin estos handlers, Express devuelve su
// página HTML de error y el front explota al parsearla (r.json()).
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Ruta no encontrada.' });
});

// Express reconoce este handler por la firma de 4 argumentos.
app.use((err, req, res, next) => {
  if (!req.path?.startsWith('/api/')) return next(err);
  const status = err?.status >= 400 && err?.status < 500 ? err.status : 500;
  console.error('Error en la API:', String(err?.message || err).slice(0, 200));
  res.status(status).json({
    error:
      status === 400
        ? 'Revisá el formulario.'
        : 'No pudimos procesar la solicitud. Probá de nuevo en un rato o escribinos por WhatsApp.',
  });
});

export default app;
