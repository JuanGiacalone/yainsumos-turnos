import { google } from 'googleapis';

export const TIME_ZONE = process.env.GOOGLE_TIMEZONE || 'America/Argentina/Buenos_Aires';
export const CALENDAR_ID = process.env.GOOGLE_CALENDAR_ID || 'primary';

const email = process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL?.trim();
let rawKey = (process.env.GOOGLE_PRIVATE_KEY || '').trim();
// En Vercel la clave puede venir con comillas externas: se las sacamos.
// En los .env/local puede venir con \n literales: los restauramos.
if (
  (rawKey.startsWith('"') && rawKey.endsWith('"')) ||
  (rawKey.startsWith("'") && rawKey.endsWith("'"))
) {
  rawKey = rawKey.slice(1, -1);
}
const key = rawKey.includes('\\n') ? rawKey.replace(/\\n/g, '\n') : rawKey;

export const isGoogleConfigured = Boolean(email && key);

let cachedClient = null;
function getCalendarClient() {
  if (cachedClient) return cachedClient;
  const auth = new google.auth.JWT({
    email,
    key,
    scopes: ['https://www.googleapis.com/auth/calendar'],
  });
  cachedClient = google.calendar({ version: 'v3', auth });
  return cachedClient;
}

/** Intervalos ocupados [{start,end}] en ISO para un rango dado. */
export async function getBusyIntervals(timeMinISO, timeMaxISO) {
  const calendar = getCalendarClient();
  const res = await calendar.freebusy.query({
    requestBody: {
      timeMin: timeMinISO,
      timeMax: timeMaxISO,
      timeZone: TIME_ZONE,
      items: [{ id: CALENDAR_ID }],
    },
  });
  const busy = res.data.calendars?.[CALENDAR_ID]?.busy || [];
  return busy.map((b) => ({ start: b.start, end: b.end }));
}

export async function createCalendarEvent({ name, phone, address, reason, details, startISO, endISO }) {
  const calendar = getCalendarClient();
  const res = await calendar.events.insert({
    calendarId: CALENDAR_ID,
    sendUpdates: 'none',
    requestBody: {
      summary: `Visita técnica — ${name}`,
      description: [
        'Turno reservado desde la web de YaInsumos.',
        '',
        `Cliente: ${name}`,
        `WhatsApp: ${phone}`,
        `Dirección: ${address}`,
        `Motivo: ${reason}`,
        details ? `Detalle: ${details}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      location: address,
      start: { dateTime: startISO, timeZone: TIME_ZONE },
      end: { dateTime: endISO, timeZone: TIME_ZONE },
      extendedProperties: {
        private: { source: 'web-turnos-yainsumos', phone },
      },
    },
  });
  return { id: res.data.id, htmlLink: res.data.htmlLink };
}
