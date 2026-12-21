import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { join } from 'node:path';
import { Pool } from 'pg';

export async function runMigrations(connectionString: string) {
  const pool = new Pool({ connectionString });
  try {
    // Works from src (ts-jest) and from dist (compiled), see nest-cli.json assets.
    const folder = join(__dirname, '..', '..', 'drizzle');
    await migrate(drizzle(pool), { migrationsFolder: folder });
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  runMigrations(process.env.DATABASE_URL!)
    .then(() => console.log('migrations applied'))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
