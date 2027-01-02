import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { fireEvent } from '@testing-library/dom';
import { describe, expect, it, vi } from 'vitest';
import { seriousViolations } from '../../../test/axe';
import { openModel, view } from './model-page-harness';

vi.mock('./model-view', async () => (await import('./model-page-harness')).modelViewModule);

const canvas = () => screen.findByRole('application', {}, { timeout: 5000 });
const press = async () => {
  const picture = await canvas();
  fireEvent.pointerDown(picture, { clientX: 10, clientY: 10 });
  fireEvent.pointerUp(picture, { clientX: 10, clientY: 10 });
};
const button = (name: string) => screen.findByRole('button', { name }, { timeout: 5000 });

describe('the section of a model', () => {
  it('cuts at a height, starting by cutting nothing', async () => {
    await openModel();
    await userEvent.selectOptions(await screen.findByLabelText('Section'), 'y');

    // The two parts of the harness reach from 0 to 6 m.
    const slider = screen.getByRole('slider', { name: 'Where the cut is' });
    expect(view.cut).toHaveBeenLastCalledWith({ axis: 'y', value: 6 });
    fireEvent.change(slider, { target: { value: '2.5' } });

    expect(view.cut).toHaveBeenLastCalledWith({ axis: 'y', value: 2.5 });
    expect(screen.getByText('2.5 m of 6 m')).toBeInTheDocument();
  });

  it('shows the model whole again', async () => {
    await openModel();
    const section = await screen.findByLabelText('Section');
    await userEvent.selectOptions(section, 'x');

    await userEvent.selectOptions(section, '');

    expect(view.cut).toHaveBeenLastCalledWith(undefined);
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });
});

describe('a measurement on a model', () => {
  it('takes two presses, says how far apart they are, and that it is no survey', async () => {
    view.point.mockReturnValueOnce([0, 0, 0]).mockReturnValueOnce([3, 4, 0]);
    await openModel();
    await userEvent.click(await button('Measure'));
    expect(screen.getByText('Press the first point. Corners are caught.')).toBeInTheDocument();

    await press();
    await press();

    expect(screen.getByText('Distance: 5 m')).toBeInTheDocument();
    expect(screen.getByText('Not a surveyed dimension.')).toBeInTheDocument();
    expect(view.mark).toHaveBeenLastCalledWith([
      [0, 0, 0],
      [3, 4, 0],
    ]);
    // A press while measuring does not pick.
    expect(view.pick).not.toHaveBeenCalled();
  });

  it('starts anew with the third press, and ignores a press beside the model', async () => {
    view.point
      .mockReturnValueOnce([0, 0, 0])
      .mockReturnValueOnce(undefined)
      .mockReturnValueOnce([1, 0, 0])
      .mockReturnValueOnce([7, 0, 0]);
    await openModel();
    await userEvent.click(await button('Measure'));

    await press();
    await press();
    expect(screen.getByText('Press the second point.')).toBeInTheDocument();
    await press();
    await press();

    expect(view.mark).toHaveBeenLastCalledWith([[7, 0, 0]]);
    expect(screen.queryByText(/^Distance/)).not.toBeInTheDocument();
  });

  it('is made without a pointer too, from the middle of the picture', async () => {
    view.point.mockReturnValue([1, 1, 1]);
    await openModel();
    await userEvent.click(await button('Measure'));

    await userEvent.click(await button('Add the point in the middle of the picture'));

    expect(view.point).toHaveBeenLastCalledWith(0, 0);
    expect(view.mark).toHaveBeenLastCalledWith([[1, 1, 1]]);
  });

  it('is dropped when what is shown changes, and when measuring ends', async () => {
    view.point.mockReturnValue([1, 1, 1]);
    await openModel();
    const measure = await button('Measure');
    await userEvent.click(measure);

    await press();
    await userEvent.selectOptions(screen.getByLabelText('Section'), 'z');
    expect(view.mark).toHaveBeenLastCalledWith([]);
    await press();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Roof' }));
    expect(view.mark).toHaveBeenLastCalledWith([]);
    await press();
    await userEvent.click(measure);

    expect(view.mark).toHaveBeenLastCalledWith([]);
    expect(measure).toHaveAttribute('aria-pressed', 'false');
  });

  it('is accessible with both tools open', async () => {
    await openModel();
    await userEvent.selectOptions(await screen.findByLabelText('Section'), 'y');
    await userEvent.click(await button('Measure'));

    expect(await seriousViolations()).toEqual([]);
  });
});
