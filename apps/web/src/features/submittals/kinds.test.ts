import { SUBMITTAL_KINDS } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { fieldsOf } from './draft-form';
import { FILE_ROLES_OF_KIND, fileRoleKey } from './file-roles';

describe('what each kind of submittal asks for', () => {
  it('asks the common fields of every kind, and its own of each', () => {
    const own = SUBMITTAL_KINDS.map((kind) => [
      kind,
      fieldsOf(kind).filter((field) =>
        ['activityNodeId', 'countryOfOrigin', 'drawingRef', 'sampleDescription'].includes(field),
      ),
    ]);
    expect(Object.fromEntries(own)).toEqual({
      mas: ['countryOfOrigin'],
      shop_drawing: ['drawingRef'],
      method_statement: ['activityNodeId'],
      rams: ['activityNodeId'],
      drawing: ['drawingRef'],
      specification: [],
      material_sample: ['sampleDescription'],
      party_approval: [],
    });
    for (const kind of SUBMITTAL_KINDS) {
      expect(fieldsOf(kind)).toEqual(
        expect.arrayContaining(['titleEn', 'titleAr', 'wbsNodeId', 'specSection']),
      );
    }
  });

  it('asks who is proposed of an approval of a company alone', () => {
    const company = SUBMITTAL_KINDS.filter((kind) => fieldsOf(kind).includes('companyName'));

    expect(company).toEqual(['party_approval']);
    expect(fieldsOf('party_approval')).toEqual(
      expect.arrayContaining(['proposedAs', 'tradeLicenceNo', 'approvedActivities']),
    );
  });

  it('calls the primary file a drawing only where it is one', () => {
    const named = SUBMITTAL_KINDS.filter((kind) =>
      FILE_ROLES_OF_KIND[kind].includes('primary'),
    ).map((kind) => [kind, fileRoleKey(kind, 'primary').split('.').at(-1)]);
    expect(Object.fromEntries(named)).toEqual({
      shop_drawing: 'primary',
      drawing: 'primary',
      method_statement: 'mainDocument',
      rams: 'mainDocument',
      specification: 'mainDocument',
      party_approval: 'tradeLicence',
    });
  });
});
