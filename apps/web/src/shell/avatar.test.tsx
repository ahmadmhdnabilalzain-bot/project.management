import { PARTY_TYPES } from '@pm/contracts';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import arShell from '../locales/ar/shell.json';
import enShell from '../locales/en/shell.json';
import { Avatar, initialOf } from './avatar';

describe('avatar', () => {
  it.each([
    ['Dev User', 'D'],
    ['محمد العلي', 'م'],
    ['  élodie', 'É'],
    ['𝒜da', '𝒜'],
  ])('takes_the_first_letter_of_%s', (name, initial) => {
    expect(initialOf(name)).toBe(initial);
  });

  it.each([null, '', '   '])('draws_a_person_when_the_name_is_%j', (name) => {
    const { container } = render(<Avatar name={name} />);
    expect(container.querySelector('svg')).not.toBeNull();
    expect(container).toHaveTextContent('');
  });
});

// A new party type must come with its words, or the project page would have none to show.
describe('party type words', () => {
  it.each([
    ['en', enShell.partyType],
    ['ar', arShell.partyType],
  ])('covers_the_catalogue_in_%s', (_, words) => {
    expect(Object.keys(words).sort()).toEqual([...PARTY_TYPES].sort());
  });
});
