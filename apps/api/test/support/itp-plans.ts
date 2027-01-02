/** Steps and reads of inspection and test plans, on the stage of `ncr-stage`. */
import { type ItpDetail, itpDetailSchema, type ItpList } from '@pm/contracts';
import { expect } from 'vitest';
import { activity, contractorQa, get, ok, refused, run, send } from './ncr-stage.js';
import type { Person } from './seats.js';

export const point = (stepNo: number, extra: object = {}) => ({
  stepNo,
  pointType: 'witness',
  title: 'Reinforcement before the pour',
  criteria: 'Bar size and cover as the approved drawing.',
  noticeHours: 24,
  checklist: [
    { itemKey: 'cover', textEn: 'Cover is right', textAr: 'الغطاء صحيح', mandatory: true },
  ],
  ...extra,
});

export const plan = (extra: object = {}) => ({
  title: 'Concrete of the columns',
  disciplineCode: 'CIVIL',
  wbsNodeId: activity,
  lang: 'en',
  points: [point(1), point(2, { pointType: 'surveillance' })],
  ...extra,
});

export const limit = (person: Person, conditions: string) =>
  run(
    `update project_member_roles set abac_conditions = $2::jsonb where project_member_id in
       (select id from project_members where user_id = $1)`,
    [person.userId, conditions],
  );

export async function draft(extra: object = {}, writer: Person = contractorQa): Promise<string> {
  const response = await ok(send(writer, 'POST', '/itps', plan(extra)), 201);
  return (response.json() as ItpDetail).id;
}

export async function read(person: Person, id: string): Promise<ItpDetail> {
  const response = await ok(get(person, `/itps/${id}`));
  return itpDetailSchema.strict().parse(response.json());
}

export const listed = async (person: Person, query = '?limit=100') =>
  (await ok(get(person, `/itps${query}`))).json() as ItpList;

export const idsSeenBy = async (person: Person) =>
  (await listed(person)).items.map((item) => item.id);

export const versionOf = async (id: string) => {
  const { rows } = await run(`select row_version from itp where id = $1`, [id]);
  return (rows[0] as { row_version: number }).row_version;
};

export const act = async (person: Person, id: string, action: string) =>
  send(person, 'POST', `/itps/${id}/${action}`, {}, await versionOf(id));

export const rewrite = async (person: Person, id: string, body: object, version?: number) =>
  send(person, 'PUT', `/itps/${id}`, body, version ?? (await versionOf(id)));

export async function decide(person: Person, id: string, outcome: string, comment?: string) {
  const { openStep } = await read(person, id);
  if (openStep === null) throw new Error('No open step for this person.');
  return send(
    person,
    'POST',
    `/workflow/steps/${openStep.stepId}/decisions`,
    { outcome, ...(comment === undefined ? {} : { comment }) },
    openStep.rowVersion,
  );
}

export const hidden = async (person: Person, id: string) => {
  await refused(get(person, `/itps/${id}`), 404);
  expect(await idsSeenBy(person)).not.toContain(id);
};
