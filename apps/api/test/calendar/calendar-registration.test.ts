import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';
import { AppModule } from '../../src/app.module.js';
import { loadConfig } from '../../src/config/index.js';
import { CalendarService } from '../../src/platform/calendar/calendar.service.js';
import { Database } from '../../src/platform/database/database.js';
import { MoneyGuard } from '../../src/platform/money-guard/money-guard.service.js';

// No module uses these platform services yet, so nothing else fails if the application forgets
// to register one. The root module is built as in production, with the database stubbed.
describe('platform services of wave 0', () => {
  it.each([
    ['the calendar', CalendarService],
    ['the money guard', MoneyGuard],
  ])('are registered in the application: %s', async (_name, service) => {
    const config = loadConfig({
      DATABASE_URL: 'postgres://pm_app:pw@localhost:5432/pm',
      LOG_LEVEL: 'silent',
      NODE_ENV: 'test',
    });
    const moduleRef = await Test.createTestingModule({ imports: [AppModule.register(config)] })
      .overrideProvider(Database)
      .useValue({})
      .compile();

    expect(moduleRef.get(service, { strict: false })).toBeInstanceOf(service);

    await moduleRef.close();
  });
});
