import { describe, expect, it } from 'vitest';
import { offeredDisciplines } from './discipline-options';

const name = (key: string) => `[${key}]`;

describe('the disciplines a new request offers', () => {
  it('are only the server’s own for a person with a limit', () => {
    const choices = { disciplines: ['MEP'], anyDiscipline: false };

    expect(offeredDisciplines(choices, name)).toEqual([{ value: 'MEP', label: '[mep]' }]);
  });

  it('are every usual one for a person without a limit, whatever a colleague is limited to', () => {
    const offered = offeredDisciplines({ disciplines: ['MEP'], anyDiscipline: true }, name);

    expect(offered.map((option) => option.value)).toEqual([
      'architecture',
      'structure',
      'MEP',
      'mechanical',
      'electrical',
      'plumbing',
      'fire',
      'elv',
      'civil',
      'landscape',
      'interiors',
    ]);
  });

  it('take the project’s spelling, and keep a code the usual list does not know', () => {
    const offered = offeredDisciplines(
      { disciplines: ['ARC', 'FACADE'], anyDiscipline: true },
      name,
    );

    expect(offered[0]).toEqual({ value: 'ARC', label: '[architecture]' });
    expect(offered.at(-1)).toEqual({ value: 'FACADE', label: 'FACADE' });
    expect(offered.map((option) => option.value)).not.toContain('architecture');
  });

  it('tell two codes of one discipline apart', () => {
    const offered = offeredDisciplines(
      { disciplines: ['HVAC', 'MEC'], anyDiscipline: false },
      name,
    );

    expect(offered.map((option) => option.label)).toEqual([
      '[mechanical] (HVAC)',
      '[mechanical] (MEC)',
    ]);
  });
});
