// Arranque local / servidor persistente (`bun run dev` y `bun run start`).
// En Vercel no se usa este archivo: la API corre como función serverless
// desde api/index.js, que importa la misma app Express.
import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import app from './app.js';
import { isGoogleConfigured } from './calendar.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.join(__dirname, '..');

const distDir = path.join(rootDir, 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(
    `YaInsumos Turnos API en http://localhost:${PORT} — modo: ${isGoogleConfigured ? 'google' : 'demo'}`,
  );
  if (!isGoogleConfigured) {
    console.log('Sin credenciales de Google: funcionando en MODO DEMO (agenda simulada).');
  }
});
