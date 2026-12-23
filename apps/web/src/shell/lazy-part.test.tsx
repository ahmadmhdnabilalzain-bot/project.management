import { render, screen } from '@testing-library/react';
import { Suspense } from 'react';
import { describe, expect, it } from 'vitest';
import { lazyPart } from './lazy-part';

const Words = ({ name }: { readonly name: string }) => <p>{`Hello ${name}`}</p>;
const Missing = ({ name }: { readonly name: string }) => <p>{`No part for ${name}`}</p>;

const show = (load: () => Promise<typeof Words>) => {
  const Part = lazyPart(load, Missing);
  render(
    <Suspense fallback={null}>
      <Part name="you" />
    </Suspense>,
  );
};

describe('a part that travels apart', () => {
  it('is shown once it has arrived', async () => {
    show(() => Promise.resolve(Words));

    expect(await screen.findByText('Hello you')).toBeInTheDocument();
  });

  it('leaves its stand-in, with the same properties, when it does not arrive', async () => {
    show(() => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));

    expect(await screen.findByText('No part for you')).toBeInTheDocument();
  });
});
