import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

// La URL SIEMPRE viene de backend/.env (DATABASE_URL). Sin valor por defecto:
// un entorno sin configurar debe fallar, no apuntar a otra base por accidente.
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  throw new Error(
    'Falta DATABASE_URL en backend/.env (copia backend/.env.example y ajusta la conexión).',
  );
}

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
  dbCredentials: {
    url,
    ssl: process.env.DB_SSL === 'true',
  },
  strict: true,
  verbose: true,
});
