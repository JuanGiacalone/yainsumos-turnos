import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { isGoogleConfigured, getBusyIntervals, createCalendarEvent, TIME_ZONE } from './calendar.js';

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
app.use(cors());
app.use(express.json());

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
function validateBooking(body) {
  const errors = {};
  const name = (body?.name || '').trim();
  const phoneDigits = (body?.phone || '').replace(/\D/g, '');
  const address = (body?.address || '').trim();
  const reason = (body?.reason || '').trim();
  const details = (body?.details || '').trim();
  if (name.length < 3) errors.name = 'Ingresá tu nombre y apellido.';
  if (phoneDigits.length < 10 || phoneDigits.length > 15)
    errors.phone = 'Ingresá un WhatsApp válido, con código de área (ej.: 223 512 3456).';
  if (address.length < 8) errors.address = 'Ingresá la dirección completa: calle, altura y barrio.';
  if (!REASONS.includes(reason)) errors.reason = 'Elegí el motivo de la visita.';
  if (details.length > 500) errors.details = 'El detalle es muy largo (máx. 500 caracteres).';
  const dateError = validateBookableDate(body?.date);
  if (dateError) errors.date = dateError;
  if (!daySlots(body?.date || '2026-01-01').includes(body?.time))
    errors.time = 'Elegí un horario dentro del horario de atención (10 a 18).';
  return { errors, value: { name, phone: (body?.phone || '').trim(), address, reason, details, date: body?.date, time: body?.time } };
}

// ---------- rutas ----------
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, mode: mode(), calendarConfigured: isGoogleConfigured, timeZone: TIME_ZONE });
});

app.get('/api/availability', async (req, res) => {
  const date = req.query.date;
  const dateError = validateBookableDate(date);
  if (dateError) return res.status(400).json({ error: dateError });
  try {
    const slots = await getAvailability(date);
    res.json({ date, mode: mode(), slots });
  } catch (err) {
    console.error('Error consultando Google Calendar:', err);
    res.status(502).json({ error: 'No pudimos consultar la agenda. Probá de nuevo en un rato o escribinos por WhatsApp.' });
  }
});

app.post('/api/bookings', async (req, res) => {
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
    res.status(201).json({ ok: true, mode: mode(), booking: value, eventId, htmlLink });
  } catch (err) {
    console.error('Error creando el turno:', err);
    res.status(502).json({ error: 'No pudimos guardar el turno. Probá de nuevo o escribinos por WhatsApp.' });
  }
});


export default app;
