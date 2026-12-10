import { buildApp } from './app.js';
import { createPool } from './db.js';

const need = (k: string) => {
  const v = process.env[k];
  if (!v) { console.error(`variável ${k} ausente (ver .env.example)`); process.exit(1); }
  return v;
};

const secret = need('SESSION_SECRET');
if (secret.length < 32) { console.error('SESSION_SECRET deve ter ao menos 32 caracteres'); process.exit(1); }
const enableDevLogin = process.env.ENABLE_DEV_LOGIN === 'true';
if (enableDevLogin && process.env.NODE_ENV === 'production') {
  console.error('ENABLE_DEV_LOGIN não pode ser usado em produção'); process.exit(1);
}

const app = buildApp({ pool: createPool(need('DATABASE_URL')), sessionSecret: secret, enableDevLogin });
app.listen({ port: Number(process.env.PORT ?? 3000), host: '0.0.0.0' })
  .then((a) => console.log(`API em ${a}`));
