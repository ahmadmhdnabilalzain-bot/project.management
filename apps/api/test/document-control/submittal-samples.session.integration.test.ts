/**
 * Where an approved material sample is handed on (design 02 §2.5.1a): once, in the decision's own
 * transaction, and only for a code that lets work proceed. Real application and sessions; the
 * register that will take it (M16) is stood in for.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MATERIAL_SAMPLES,
  type MaterialSamples,
  MaterialSamplesRegistry,
  noMaterialSamples,
} from '../../src/modules/document-control/submittals/material-samples.port.js';
import {
  addRequiredFiles,
  addFile,
  commanded,
  create,
  decide,
  decided,
  read,
  startStoryWith,
  stopStory,
} from './submittal-story.fixture.js';

const publishApproved = vi.fn<MaterialSamples['publishApproved']>();
const approvalRejected = vi.fn<MaterialSamples['approvalRejected']>();

beforeAll(() =>
  startStoryWith((builder) => {
    builder.overrideProvider(MATERIAL_SAMPLES).useValue({ publishApproved, approvalRejected });
    // What the samples module asks of a draft is tested in `test/samples`; here it stands aside.
    builder
      .overrideProvider(MaterialSamplesRegistry)
      .useValue({ ...noMaterialSamples, register: () => undefined });
  }),
);
afterAll(stopStory);
beforeEach(() => {
  publishApproved.mockReset().mockResolvedValue(undefined);
  approvalRejected.mockReset().mockResolvedValue(undefined);
});

async function sampleWithTheConsultant(): Promise<string> {
  const id = await create({
    kind: 'material_sample',
    countryOfOrigin: undefined,
    sampleDescription: 'Honed stone tile, 600 by 600, warm grey.',
  });
  await addFile(id, 'sample_submitted');
  await commanded('engineer', id, 'submit');
  await decided('checker', id, { outcome: 'approved' });
  return id;
}

const answer = (outcome: string) =>
  outcome === 'approved' ? { outcome } : { outcome, comment: 'The edge differs from the board.' };

describe('a material sample the consultant answers', () => {
  it.each(['approved', 'approved_with_comments'])('is handed on once when %s', async (outcome) => {
    const id = await sampleWithTheConsultant();
    expect(publishApproved).not.toHaveBeenCalled();

    await decided('resident', id, answer(outcome));

    expect(publishApproved).toHaveBeenCalledTimes(1);
    expect(publishApproved.mock.calls[0]?.[1]).toMatchObject({ submittalId: id, cycle: 1 });
  });

  it.each(['revise_and_resubmit', 'rejected'])('is not handed on when %s', async (outcome) => {
    const id = await sampleWithTheConsultant();

    await decided('resident', id, answer(outcome));

    expect(publishApproved).not.toHaveBeenCalled();
    // Only a rejection ends an earlier approval; a return leaves it standing.
    expect(approvalRejected).toHaveBeenCalledTimes(outcome === 'rejected' ? 1 : 0);
  });

  it('is not handed on when its sender withdraws it instead', async () => {
    const id = await sampleWithTheConsultant();

    await commanded('manager', id, 'withdraw');

    expect((await read('engineer', id)).state).toBe('withdrawn');
    expect(publishApproved).not.toHaveBeenCalled();
  });

  it('keeps no answer whose hand-over fails', async () => {
    const id = await sampleWithTheConsultant();
    publishApproved.mockRejectedValueOnce(new Error('The register is not there.'));

    const failed = await decide('resident', id, answer('approved'));

    expect(failed.statusCode, failed.body).toBe(500);
    expect((await read('engineer', id)).state).toBe('in_review');
    await decided('resident', id, answer('approved'));
    expect((await read('engineer', id)).state).toBe('approved');
  });
});

describe('another kind of submittal', () => {
  it('is never handed on', async () => {
    const id = await create();
    await addRequiredFiles(id);
    await commanded('engineer', id, 'submit');
    await decided('checker', id, { outcome: 'approved' });

    await decided('resident', id, answer('approved'));

    expect((await read('engineer', id)).state).toBe('approved');
    expect(publishApproved).not.toHaveBeenCalled();
  });
});
