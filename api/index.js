// Función serverless para Vercel: exporta la app Express de /api.
// Las rutas reales (/api/health, /api/availability, /api/bookings)
// se definen en server/app.js y llegan acá vía el rewrite de vercel.json.
import app from '../server/app.js';

export default app;
