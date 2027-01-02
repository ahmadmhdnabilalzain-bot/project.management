import { describe, expect, it } from 'vitest';
import { addDsrWorkLineRequestSchema, updateDsrWorkLineRequestSchema } from './reports.js';

const line = (quantityDone: number, uom: string) => ({
  locationId: '00000000-0000-4000-8000-000000000001',
  workTypeText: 'Blockwork',
  description: 'Level 6 partitions',
  quantityDone,
  uom,
});

describe('the quantity of a work line', () => {
  it.each([addDsrWorkLineRequestSchema, updateDsrWorkLineRequestSchema])(
    'is a quantity, never a price split over two fields',
    (schema) => {
      expect(schema.safeParse(line(40, 'm2')).success).toBe(true);
      expect(schema.safeParse(line(5000, 'AED')).success).toBe(false);
      expect(schema.safeParse(line(5000, 'dirhams')).success).toBe(false);
    },
  );
});

describe('the trade of a work line', () => {
  it.each([addDsrWorkLineRequestSchema, updateDsrWorkLineRequestSchema])(
    'is a code, never a price',
    (schema) => {
      const withCode = (disciplineCode: string) => ({ ...line(40, 'm2'), disciplineCode });

      expect(schema.safeParse(withCode('CIV')).success).toBe(true);
      expect(schema.safeParse(withCode('AED5000')).success).toBe(false);
    },
  );
});
