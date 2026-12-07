import { defineConfig } from 'drizzle-kit';

// drizzle-kit is a build-time tool that runs outside the application, so it is
// the one place besides `src/config` allowed to read the environment. It
// connects as the *migration owner* role, never the runtime application role.
const migrationUrl = process.env['DATABASE_MIGRATION_URL'];

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/platform/database/schema/index.ts',
  out: './drizzle',
  ...(migrationUrl === undefined ? {} : { dbCredentials: { url: migrationUrl } }),
  strict: true,
  verbose: true,
});
