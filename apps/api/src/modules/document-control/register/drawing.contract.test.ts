import { describe, expect, it } from 'vitest';
import { createDrawingRequestSchema, createRevisionRequestSchema } from './drawing.contract.js';

const drawing = { titleEn: 'Ground floor plan', disciplineCode: 'ARC', drawingType: 'ifc' };

describe('the request to add a drawing', () => {
  it('accepts an English or an Arabic title', () => {
    expect(createDrawingRequestSchema.safeParse(drawing).success).toBe(true);
    const { titleEn: _, ...rest } = drawing;
    expect(createDrawingRequestSchema.safeParse({ ...rest, titleAr: 'مخطط' }).success).toBe(true);
    expect(createDrawingRequestSchema.safeParse(rest).success).toBe(false);
  });

  it('has no field for a number: only NumberingService gives one', () => {
    expect(createDrawingRequestSchema.safeParse({ ...drawing, ref: 'X-1' }).success).toBe(false);
  });

  it.each(['titleEn', 'phase'])('refuses a price in %s', (field) => {
    const body = { ...drawing, [field]: 'Variation AED 45,000' };

    expect(createDrawingRequestSchema.safeParse(body).success).toBe(false);
  });

  it('refuses a price in the reason for issue', () => {
    expect(
      createRevisionRequestSchema.safeParse({ reasonForIssue: 'Adds AED 45,000 of works' }).success,
    ).toBe(false);
  });
});
