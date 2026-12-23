import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { seriousViolations } from '../../../test/axe';
import { renderUi } from '../../../test/render-ui';
import { MaterialsArea } from './materials-area';
import { area } from './test-data';
import type { Viewer } from './rules';

const client: Viewer = { companyId: 'dev-cedar-plateau', side: 'client' };
const contractor: Viewer = { companyId: 'gc-ironbark', side: 'contractor' };

const open = (viewer: Viewer, language: 'en' | 'ar' = 'en') =>
  renderUi(<MaterialsArea {...area} viewer={viewer} />, { language });

const goTo = (name: string) => userEvent.click(screen.getByRole('link', { name }));

describe('the materials area', () => {
  it('shows the samples with a picture and the preview mark', async () => {
    await open(contractor);

    expect(await screen.findByRole('heading', { level: 1, name: 'Materials' })).toBeInTheDocument();
    expect(screen.getByText('Preview')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Grey floor tile' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Feature panel' })).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('keeps what is not approved from the client side', async () => {
    await open(client);

    await screen.findByRole('link', { name: 'Grey floor tile' });

    expect(screen.queryByText('Feature panel')).not.toBeInTheDocument();
  });

  it('opens a sample with the approved and the installed side by side, and its deliveries', async () => {
    await open(contractor);

    await userEvent.click(await screen.findByRole('link', { name: 'Grey floor tile' }));

    expect(await screen.findByText('Differs from the sample')).toBeInTheDocument();
    expect(screen.getByText('Installed on site')).toBeInTheDocument();
    expect(screen.getByText('999-DN-1')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows a price to the buyer and to nobody else', async () => {
    await open(contractor);
    await screen.findByRole('link', { name: 'Deliveries' });
    await goTo('Deliveries');
    expect(
      await screen.findByRole('columnheader', { name: 'Unit price (AED)' }),
    ).toBeInTheDocument();
  });

  it('shows the client the delivery and no price', async () => {
    await open(client);
    await screen.findByRole('link', { name: 'Deliveries' });
    await goTo('Deliveries');

    expect(await screen.findByText('999-DN-1')).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /price/i })).not.toBeInTheDocument();
    expect(screen.queryByText('68')).not.toBeInTheDocument();
  });

  it('says what runs out and what is late', async () => {
    await open(contractor);
    await screen.findByRole('link', { name: 'Stock' });
    await goTo('Stock');
    expect(await screen.findByText('Runs out within two weeks')).toBeInTheDocument();
    await goTo('Long lead');
    expect(await screen.findByText('7 days late')).toBeInTheDocument();
    expect(await seriousViolations()).toEqual([]);
  });

  it('reads in Arabic', async () => {
    await open(contractor, 'ar');

    expect(await screen.findByRole('heading', { level: 1, name: 'المواد' })).toBeInTheDocument();
    await waitFor(() => {
      expect(document.documentElement.dir).toBe('rtl');
    });
  });
});
