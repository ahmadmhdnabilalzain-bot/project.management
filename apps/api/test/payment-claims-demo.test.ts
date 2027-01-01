/** The demo claims: the ones the showcase shows, written as their companies would write them. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEMO_CLAIMS } from '../src/modules/payment-claims/demo-claims.js';

const data = (file: string): unknown =>
  parse(
    readFileSync(
      new URL(`../../web/src/features/showcase/money/data/${file}.yaml`, import.meta.url),
      'utf8',
    ),
  );

interface Shown {
  id: string;
  number: string;
  contract: string;
  stage: string;
  submitted_day: number;
  certified_day: number | null;
  due_day: number;
  paid_day: number | null;
}

describe('the demo claims', () => {
  it('are_the_claims_of_the_showcase_with_their_days_and_amounts', () => {
    const shown = (data('shared') as { claims: Shown[] }).claims;
    const amounts = new Map(
      ['gc-ironbark', 'mep-palmcool'].flatMap((file) =>
        (data(file) as { claim_amounts: { claim: string; net_aed: number }[] }).claim_amounts.map(
          (row) => [row.claim, row.net_aed] as const,
        ),
      ),
    );

    expect(DEMO_CLAIMS).toEqual(
      shown.map((claim) => ({
        claimNo: Number(claim.number.split('-').at(-1)),
        contract: claim.contract,
        stage: claim.stage,
        submittedDay: claim.submitted_day,
        certifiedDay: claim.certified_day,
        dueDay: claim.due_day,
        paidDay: claim.paid_day,
        amountAed: amounts.get(claim.id),
      })),
    );
  });
});
