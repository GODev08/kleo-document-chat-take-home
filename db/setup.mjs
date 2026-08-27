// Applies db/schema.sql to the database in DATABASE_URL.
// Usage: pnpm db:setup   (reads .env.local)
import { neon } from '@neondatabase/serverless';
import { readFileSync } from 'node:fs';

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Copy .env.example to .env.local first.');
  process.exit(1);
}

const sql = neon(process.env.DATABASE_URL);

const statements = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  .split('\n')
  .filter((line) => !line.trim().startsWith('--'))
  .join('\n')
  .split(';')
  .map((statement) => statement.trim())
  .filter(Boolean);

for (const statement of statements) {
  await sql.query(statement);
  console.log('applied:', statement.split('\n')[0].slice(0, 64));
}

const tables = await sql`
  SELECT table_name FROM information_schema.tables
  WHERE table_schema = 'public' ORDER BY table_name
`;
console.log('\nTables:', tables.map((row) => row.table_name).join(', '));
