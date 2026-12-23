import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { initialsOf, SpecimenCard } from './specimen-card';

const labels = {
  title: 'Specimen identity card of Ravi Nair',
  specimen: 'SPECIMEN',
  name: 'Name',
  number: 'Number',
  nationality: 'Nationality',
  expiry: 'Valid until',
  notADocument: 'A sample drawn for this demo. Not an identity document.',
};

describe('the specimen card', () => {
  it('says that it is a specimen and no document, and shows initials in place of a face', () => {
    render(
      <SpecimenCard
        labels={labels}
        name="Ravi Nair"
        number="999-EID-041"
        nationality="India"
        expiry="12 May 2027"
      />,
    );

    const card = screen.getByRole('figure', { name: labels.title });
    expect(card).toHaveTextContent('SPECIMEN');
    expect(card).toHaveTextContent('Not an identity document');
    expect(card).toHaveTextContent('999-EID-041');
    expect(card.querySelector('img')).toBeNull();
  });

  it.each([
    ['Ravi Nair', 'R N'],
    ['رافي ناير', 'ر ن'],
    ['Sami', 'S'],
  ])('takes the initials of %s', (name, initials) => {
    expect(initialsOf(name)).toBe(initials);
  });
});
