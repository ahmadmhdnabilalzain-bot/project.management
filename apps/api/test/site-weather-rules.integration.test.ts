import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WeatherIngestService } from '../src/modules/site/weather/weather-ingest.service.js';
import { PROJECT_A1, seedTenantsAndProjects, TENANT_A } from './support/authority-requirements.js';
import { startMigratedPostgres, type MigratedPostgres } from './support/migrated-postgres.js';

// The constraints of weather_observations (the database refuses a broken reading whatever wrote
// it), and the refusal of synthetic readings in a production installation.

let postgres: MigratedPostgres;

beforeAll(async () => {
  postgres = await startMigratedPostgres();
  await seedTenantsAndProjects(postgres);
});

afterAll(async () => {
  await postgres.stop();
});

describe('the table rules', () => {
  const insert = (column: string, value: string) => {
    const row = {
      tenant_id: TENANT_A,
      project_id: PROJECT_A1,
      observed_at: '2026-09-01T00:00:00Z',
      time_zone: 'Asia/Dubai',
      source: 'test',
      station_id: 'S1',
      distance_to_site_m: '1',
      temperature_c: '30',
      humidity_pct: '30',
      wind_speed_kmh: '1',
      visibility_m: '1',
      rain_mm: '0',
      raw_payload_hash: 'a'.repeat(64),
      [column]: value,
    };
    const names = Object.keys(row);
    return postgres.adminPool.query(
      `insert into weather_observations (${names.join(', ')})
       values (${names.map((_name, index) => `$${String(index + 1)}`).join(', ')})`,
      Object.values(row),
    );
  };

  it.each([
    ['temperature_c', '66'],
    ['humidity_pct', '101'],
    ['wind_speed_kmh', '-1'],
    ['rain_mm', '501'],
    ['visibility_m', '-1'],
    ['source', 'Demo Feed'],
    ['time_zone', 'UTC'],
    ['heat_index_c', '40'],
  ])('refuses %s = %s', async (column, value) => {
    await expect(insert(column, value)).rejects.toMatchObject({ code: '23514' });
  });
});

describe('synthetic demo weather', () => {
  it('is_refused_in_production', async () => {
    const guarded = new WeatherIngestService(
      // Nothing below is reached: the refusal comes before any fetch.
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      'production',
    );
    await expect(
      guarded.ingest(
        { key: 'demo_synthetic', fetchObservations: () => Promise.resolve([]) },
        {
          tenantId: TENANT_A,
          projectId: PROJECT_A1,
          site: { latitude: 25.2, longitude: 55.3 },
          since: new Date(0),
        },
      ),
    ).rejects.toThrow('production profile');
  });
});
