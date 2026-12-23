import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Print, StageLine, StageRing, Waits, type Stage } from './daylight';

const stages: readonly Stage[] = [
  { id: 'design', label: 'Design', state: 'done' },
  { id: 'tender', label: 'Tender', state: 'done' },
  { id: 'construction', label: 'Construction', state: 'now' },
  { id: 'handover', label: 'Handover', state: 'open' },
];

describe('the parts of a main page', () => {
  it('names_the_ring_and_marks_one_step_as_now', () => {
    render(
      <>
        <StageRing stages={stages} label="Stage: Construction" />
        <StageLine stages={stages} />
      </>,
    );
    expect(screen.getByRole('img', { name: 'Stage: Construction' })).toBeInTheDocument();
    expect(
      screen.getAllByRole('listitem').map((item) => item.getAttribute('aria-current')),
    ).toEqual([null, null, 'step', null]);
  });

  it('gives_the_yellow_bar_only_to_what_waits', () => {
    const { rerender } = render(
      <Waits title="2 wait" isWaiting>
        x
      </Waits>,
    );
    expect(screen.getByRole('heading', { name: '2 wait' })).toHaveClass('border-now');
    rerender(
      <Waits title="Nothing waits" isWaiting={false}>
        x
      </Waits>,
    );
    expect(screen.getByRole('heading', { name: 'Nothing waits' })).not.toHaveClass('border-now');
  });

  it('frames_a_picture_with_its_words', () => {
    render(<Print src="a.webp" alt="Level 3 slab" caption="4 December" />);
    expect(screen.getByRole('img', { name: 'Level 3 slab' })).toBeInTheDocument();
    expect(screen.getByText('4 December')).toBeInTheDocument();
  });
});
