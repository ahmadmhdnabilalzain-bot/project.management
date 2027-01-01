import { pgTable, uuid } from 'drizzle-orm/pg-core';
export * from '../src/platform/database/schema/index';
export const probeThing = pgTable('probe_thing', { id: uuid('id').primaryKey() });
