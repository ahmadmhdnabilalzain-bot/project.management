import { dsrSchema, problemDetailsSchema, type Dsr } from '@pm/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type ReportWorld, startReportWorld } from './support/daily-report-world.js';

// Sending a daily report for the consultant's look, through the approval engine and its own
// decision route, with people the engine finds by their seats (design 03 sections 3.2 and 4).

let w: ReportWorld;

beforeAll(async () => {
  w = await startReportWorld();
});

afterAll(async () => {
  await w.stop();
});

const dsr = (response: { statusCode: number; body: string; json: () => unknown }): Dsr => {
  expect(response.statusCode, response.body).toBeLessThan(300);
  return dsrSchema.parse(response.json());
};

describe('the demo story: send the day, the consultant counter-signs it', () => {
  it('goes to the project manager, then to the consultant, and ends counter-signed', async () => {
    const draft = await w.draft();
    const unstated = await w.call(
      'POST',
      `/daily-reports/${draft.id}/submit`,
      undefined,
      draft.rowVersion,
    );
    const stated = dsr(
      await w.call(
        'PATCH',
        `/daily-reports/${draft.id}`,
        { siteStatus: 'working' },
        draft.rowVersion,
      ),
    );
    const silent = await w.call(
      'POST',
      `/daily-reports/${draft.id}/submit`,
      undefined,
      stated.rowVersion,
    );
    const weathered = dsr(
      await w.call('PUT', `/daily-reports/${draft.id}/weather`, {
        typed: {
          minTempC: 22,
          maxTempC: 31,
          maxHumidityPct: null,
          maxWindKmh: null,
          rainMm: null,
          events: [],
          reason: 'Seen on site.',
        },
      }),
    );

    // Nobody was recorded at the gate, so the numbers are typed: never a silent zero.
    const uncounted = await w.call(
      'POST',
      `/daily-reports/${draft.id}/submit`,
      undefined,
      weathered.rowVersion,
    );
    const typed = dsr(
      await w.call(
        'PATCH',
        `/daily-reports/${draft.id}`,
        { typedManpower: [{ tradeCode: 'mason', headcount: 7 }] },
        weathered.rowVersion,
      ),
    );

    const sent = dsr(
      await w.call('POST', `/daily-reports/${draft.id}/submit`, undefined, typed.rowVersion),
    );
    expect(problemDetailsSchema.parse(uncounted.json()).code).toBe('DSR_MANPOWER_MISSING');
    expect(sent).toMatchObject({
      manpowerSource: 'typed',
      manpower: [{ organisationId: w.engineer.orgId, tradeCode: 'mason', headcount: 7 }],
    });

    expect(problemDetailsSchema.parse(unstated.json()).code).toBe('DSR_SITE_STATUS_MISSING');
    expect(problemDetailsSchema.parse(silent.json()).code).toBe('DSR_WEATHER_MISSING');
    expect(sent).toMatchObject({ status: 'submitted', submissionNo: 1, lockedHash: null });
    expect(sent.lockDueAt).not.toBeNull();
    expect(sent.sections[0]?.status).toBe('submitted');

    const [review] = await w.openStep(draft.id);
    expect(review).toMatchObject({ step_key: 'contractorReview', users: [w.manager.userId] });
    w.as(w.manager);
    if (review === undefined) throw new Error('No open step.');
    const reviewed = await w.decide(review.id, review.row_version, { outcome: 'approved' });
    expect(reviewed.statusCode, reviewed.body).toBe(200);

    const [sign] = await w.openStep(draft.id);
    expect(sign).toMatchObject({ step_key: 'countersign', users: [w.consultant.userId] });
    w.as(w.consultant);
    if (sign === undefined) throw new Error('No open step.');
    const back = await w.decide(sign.id, sign.row_version, {
      outcome: 'revise_and_resubmit',
      comment: 'Name the grid lines.',
    });
    expect(back.statusCode, back.body).toBe(200);
    expect(dsr(await w.call('GET', `/daily-reports/${draft.id}`))).toMatchObject({
      status: 'returned',
      lockDueAt: null,
    });

    w.as(w.manager);
    const returned = dsr(await w.call('GET', `/daily-reports/${draft.id}`));
    const again = dsr(
      await w.call('POST', `/daily-reports/${draft.id}/submit`, undefined, returned.rowVersion),
    );
    expect(again).toMatchObject({ status: 'submitted', submissionNo: 2 });
    // A project manager could have reviewed it, so it goes straight to the consultant.
    const [direct] = await w.openStep(draft.id);
    expect(direct).toMatchObject({ step_key: 'countersign', users: [w.consultant.userId] });
    w.as(w.consultant);
    if (direct === undefined) throw new Error('No open step.');
    const signed = await w.decide(direct.id, direct.row_version, { outcome: 'approved' });
    expect(signed.statusCode, signed.body).toBe(200);

    const done = dsr(await w.call('GET', `/daily-reports/${draft.id}`));
    expect(done).toMatchObject({ status: 'countersigned' });
    expect(done.countersignedAt).not.toBeNull();
  });
});
