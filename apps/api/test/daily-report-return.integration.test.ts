// A report sent back is corrected and sent again, by each of the two looks. A person limited to
// their own records writes their own lines in a report somebody else opened. Real sessions.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Dsr, dsrSchema } from '@pm/contracts';
import { dubaiDateOf } from '../src/platform/calendar/civil-date.js';
import {
  type Caller,
  LOCATION,
  type Party,
  type SessionWorld,
  startSessionWorld,
} from './support/daily-report-session.js';

const TODAY = dubaiDateOf(new Date());
const line = (description: string) => ({
  clientId: randomUUID(),
  disciplineCode: 'CIV',
  locationId: LOCATION,
  workTypeText: 'Blockwork',
  description,
  lang: 'en',
});
const TYPED = {
  minTempC: 20,
  maxTempC: 28,
  maxHumidityPct: null,
  maxWindKmh: null,
  rainMm: null,
  events: [],
  reason: 'Seen on site.',
};

let w: SessionWorld;
let foreman: Caller;
let reportId: string;

const as =
  (who: Party): Caller =>
  (...request) =>
    w.call(who, ...request);

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

const read = async (who: Party = 'manager') =>
  dsr(await as(who)('GET', `daily-reports/${reportId}`));
const compilerSection = async () => {
  const [section] = (await read()).sections.filter((one) => one.isCompilerSection);
  if (section === undefined) throw new Error('No compiler section.');
  return section;
};

const send = async () =>
  as('engineer')(
    'POST',
    `daily-reports/${reportId}/submit`,
    undefined,
    (await read('engineer')).rowVersion,
  );

const decide = async (who: Party, outcome: 'approved' | 'revise_and_resubmit') => {
  const step = (await read(who)).openStep;
  const answer = await as(who)(
    'POST',
    `workflow/steps/${step?.stepId ?? ''}/decisions`,
    { outcome, comment: 'Please look again.' },
    step?.rowVersion,
  );
  expect(answer.statusCode, answer.body).toBe(200);
};

/** The compiler adds a line after a return, hands the section over and sends the report again. */
const correctAndSendAgain = async (description: string) => {
  const section = await compilerSection();
  expect(section.status).toBe('returned');
  dsr(await as('manager')('POST', `dsr-sections/${section.id}/work-lines`, line(description)));
  dsr(
    await as('manager')(
      'POST',
      `dsr-sections/${section.id}/submit`,
      undefined,
      (await compilerSection()).rowVersion,
    ),
  );
  expect(dsr(await send()).status).toBe('submitted');
};

beforeAll(async () => {
  w = await startSessionWorld({ bucket: 'pm-report-return' });
  foreman = await w.join('manager', 'foreman');
  const manager = as('manager');
  const opened = dsr(await manager('PUT', `daily-reports/by-key/${TODAY}`, {}));
  reportId = opened.id;
  let report = await read();
  report = dsr(
    await manager(
      'PATCH',
      `daily-reports/${reportId}`,
      { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 4 }] },
      report.rowVersion,
    ),
  );
  dsr(
    await manager('PUT', `daily-reports/${reportId}/weather`, { typed: TYPED }, report.rowVersion),
  );
}, 300_000);

afterAll(async () => {
  await w.stop();
});

describe('a person limited to their own records, in a report somebody else opened', () => {
  it('writes and changes their own line', async () => {
    const section = await compilerSection();
    const added = dsr(
      await foreman('POST', `dsr-sections/${section.id}/work-lines`, line('By the foreman.')),
    );
    const own = added.sections[0]?.workLines.find((one) => one.description === 'By the foreman.');
    const { clientId: _client, ...changed } = line('By the foreman, corrected.');

    const answer = await foreman(
      'PUT',
      `dsr-sections/${section.id}/work-lines/${own?.id ?? ''}`,
      changed,
      own?.rowVersion,
    );

    expect(answer.statusCode, answer.body).toBe(200);
  });
});

describe('a foreman of another company, in the section the compiler opened for them', () => {
  it('writes a line and adds a photo', async () => {
    const organisationId = w.members.sectionWriter.organisationId;
    const opened = await foreman('POST', `daily-reports/${reportId}/sections`, { organisationId });
    const section = dsr(opened).sections.find((one) => one.organisationId === organisationId);
    const theirs = await w.join('sectionWriter', 'foreman');

    const added = await theirs('POST', `dsr-sections/${section?.id ?? ''}/work-lines`, {
      ...line('By their foreman.'),
    });
    const slot = await theirs('POST', 'attachments', {
      recordType: 'dsr_section',
      recordId: section?.id,
      filename: 'wall.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1000,
    });

    expect([added.statusCode, slot.statusCode], `${added.body} ${slot.body}`).toEqual([201, 201]);
    await as('sectionWriter')(
      'POST',
      `dsr-sections/${section?.id ?? ''}/submit`,
      undefined,
      dsr(added).sections.find((one) => one.id === section?.id)?.rowVersion,
    );
  });
});

describe('a report the contractor’s manager sends back', () => {
  it('is corrected by the company that compiles it and sent again', async () => {
    dsr(await send());
    await decide('manager', 'revise_and_resubmit');

    await correctAndSendAgain('Added after the first return.');
  });
});

describe('a report the consultant sends back', () => {
  it('is corrected by the company that compiles it and sent again', async () => {
    await decide('manager', 'approved');
    await decide('resident', 'revise_and_resubmit');

    expect((await compilerSection()).status).toBe('returned');
    expect(dsr(await send()).status).toBe('submitted');
  });
});

describe('a report that is locked', () => {
  it('refuses the consultant’s return, and stays locked', async () => {
    await decide('manager', 'approved');
    const step = (await read('resident')).openStep;
    const client = await w.fixture.adminPool.connect();
    try {
      await client.query('set session_replication_role = replica');
      await client.query(
        `update daily_site_reports set status = 'locked', locked_at = now(), locked_hash = $2
          where id = $1`,
        [reportId, '0'.repeat(64)],
      );
      await client.query('reset session_replication_role');
    } finally {
      client.release();
    }

    const answer = await as('resident')(
      'POST',
      `workflow/steps/${step?.stepId ?? ''}/decisions`,
      { outcome: 'revise_and_resubmit', comment: 'Too late.' },
      step?.rowVersion,
    );

    expect(answer.statusCode, answer.body).toBe(422);
    expect((await read()).status).toBe('locked');
  });
});

describe('two requests at once', () => {
  it('make one report of a day, and one of the two says it was there', async () => {
    const yesterday = dubaiDateOf(new Date(Date.now() - 86_400_000));
    const open = () =>
      as('manager')('PUT', `daily-reports/by-key/${yesterday}`, { lateReason: 'Written late.' });

    const [first, second] = await Promise.all([open(), open()]);

    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 201]);
    expect(dsr(first).id).toBe(dsr(second).id);
  });

  it('send a report once', async () => {
    const yesterday = dubaiDateOf(new Date(Date.now() - 86_400_000));
    let report = dsr(await as('manager')('PUT', `daily-reports/by-key/${yesterday}`, {}));
    const path = `daily-reports/${report.id}`;
    dsr(
      await as('manager')(
        'POST',
        `dsr-sections/${report.sections[0]?.id ?? ''}/work-lines`,
        line('Yesterday.'),
      ),
    );
    report = dsr(
      await as('manager')(
        'PATCH',
        path,
        { siteStatus: 'working', typedManpower: [{ tradeCode: 'mason', headcount: 2 }] },
        report.rowVersion,
      ),
    );
    report = dsr(
      await as('manager')('PUT', `${path}/weather`, { typed: TYPED }, report.rowVersion),
    );
    const submit = () => as('engineer')('POST', `${path}/submit`, undefined, report.rowVersion);

    const statuses = (await Promise.all([submit(), submit()])).map((one) => one.statusCode);

    expect(statuses.filter((status) => status < 300)).toHaveLength(1);
    expect(statuses.filter((status) => status >= 400 && status < 500)).toHaveLength(1);
  });
});
