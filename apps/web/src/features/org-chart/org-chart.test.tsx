import {
  createHolderRoute,
  createPositionRoute,
  getOrgChartRoute,
  type OrgChart,
  type RouteContract,
  updateHolderRoute,
} from '@pm/contracts';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CallOptions } from '../../api/client';
import { seriousViolations } from '../../test/axe';
import { TEST_PROJECT } from '../../test/fake-ids';
import { renderApp } from '../../test/render-app';

const path = `/projects/${TEST_PROJECT.projectId}/organisation`;
const id = (n: number) => `0190c7a1-0000-7000-8000-0000000a${String(n).padStart(4, '0')}`;

const company = (
  n: number,
  partyType: string,
  nameEn: string,
  nameAr: string | null,
  mayEdit: boolean,
): OrgChart['companies'][number] => ({
  participantId: id(n),
  nameEn,
  nameAr,
  partyType,
  recordOnly: partyType === 'domestic_subcontractor',
  mayEdit,
  roleIds: mayEdit ? [id(300)] : [],
  seats: [],
  gaps: [],
  members: mayEdit ? [{ userId: id(900), name: 'Dina Invented' }] : [],
});

const manager = {
  id: id(100),
  roleCode: 'project_manager',
  roleNameEn: 'Project manager',
  roleNameAr: 'مدير المشروع',
  titleEn: null,
  titleAr: null,
  slotLabel: null,
  rowVersion: 1,
  contactAllowed: true,
  holders: [
    {
      id: id(200),
      kind: 'contact' as const,
      name: 'Faris Invented',
      workPhone: '+971 4 000 0000',
      workEmail: 'faris@ironbark.example.com',
      validFrom: '2026-12-01',
      contactVisibility: null,
      rowVersion: 3,
    },
  ],
};
const vacant = { ...manager, id: id(101), roleNameEn: 'Planner', roleNameAr: 'مخطط', holders: [] };

const chart = (mayEdit: boolean): OrgChart => ({
  roles: mayEdit ? [{ id: id(300), code: 'planner', nameEn: 'Planner', nameAr: 'مخطط' }] : [],
  companies: [
    {
      ...company(1, 'main_contractor', 'Ironbark Contracting', 'أيرونبارك للمقاولات', mayEdit),
      seats: [manager, vacant],
      gaps: [
        {
          roleCode: 'hse_officer',
          roleNameEn: 'HSE officer',
          roleNameAr: 'مسؤول السلامة',
          missing: 1,
          basis: 'practice',
        },
      ],
    },
    company(2, 'developer', 'Cedar Plateau', null, false),
    company(3, 'domestic_subcontractor', 'Meadowlark Ceilings', null, false),
  ],
});

function server(mayEdit: boolean) {
  const call = vi.fn((route: RouteContract, _options: CallOptions = {}): Promise<unknown> => {
    if (route.operationId === getOrgChartRoute.operationId) {
      return Promise.resolve({ status: 200, data: chart(mayEdit) });
    }
    return Promise.resolve({ status: 201, data: { id: id(500), rowVersion: 1 } });
  });
  const file = () => Promise.reject(new Error('This page prints nothing.'));
  return { call, client: { call: call as never, file } };
}

const open = (mayEdit: boolean, language: 'en' | 'ar' = 'en') => {
  const api = server(mayEdit);
  return renderApp({
    path,
    language,
    permissions: ['org_chart:view'],
    apiClient: api.client,
  }).then(() => api);
};
const sent = (api: ReturnType<typeof server>, route: RouteContract) =>
  api.call.mock.calls.filter(([one]) => one.operationId === route.operationId).map(([, o]) => o);

describe('the organisation page', () => {
  it('reads from the client down, with the people, their work contacts and the gaps', async () => {
    await open(false);

    expect(await screen.findByRole('heading', { name: 'Client side' })).toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 2 }).map((one) => one.textContent);
    expect(headings).toEqual(['Client side', 'Contractors', 'Subcontractors']);
    expect(screen.getByText('Faris Invented')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '+971 4 000 0000' })).toHaveAttribute(
      'href',
      'tel:+971 4 000 0000',
    );
    expect(screen.getByText('Vacant')).toBeInTheDocument();
    expect(screen.getByText('HSE officer')).toBeInTheDocument();
    expect(screen.getByText('No sign-in')).toBeInTheDocument();
    // Somebody who may change nothing is offered nothing.
    expect(
      screen.queryByRole('button', { name: /Add a seat|Put a person|End holding/ }),
    ).toBeNull();
    expect(await seriousViolations()).toEqual([]);
  });

  it('names companies and seats in arabic where they have an arabic name', async () => {
    await open(false, 'ar');

    const name = await screen.findByText('أيرونبارك للمقاولات');
    expect(name).toHaveAttribute('lang', 'ar');
    expect(screen.getByText('مدير المشروع')).toBeInTheDocument();
    expect(screen.getByText('Cedar Plateau')).toHaveAttribute('lang', 'en');
    expect(await seriousViolations()).toEqual([]);
  });

  it('shows the same seats as a table', async () => {
    await open(false);

    await userEvent.click(await screen.findByRole('button', { name: 'Show as a table' }));

    const table = screen.getByRole('table', { name: 'Companies, seats and holders' });
    expect(within(table).getByRole('row', { name: /Project manager/ })).toHaveTextContent(
      'Faris Invented',
    );
    expect(within(table).getByRole('row', { name: /Planner/ })).toHaveTextContent('Vacant');
  });

  it('adds a seat and seats a member of the company', async () => {
    const api = await open(true);

    await userEvent.click(await screen.findByRole('button', { name: /Add a seat/ }));
    await userEvent.selectOptions(screen.getByLabelText(/Role/), id(300));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(sent(api, createPositionRoute)).toMatchObject([
      { body: { participantId: id(1), staffRoleId: id(300) } },
    ]);

    await userEvent.click(await screen.findByRole('button', { name: /Put a person/ }));
    await userEvent.selectOptions(screen.getByLabelText(/Who/), id(900));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(sent(api, createHolderRoute)).toMatchObject([
      { params: { positionId: id(101) }, body: { kind: 'user', userId: id(900) } },
    ]);
  });

  it('ends a holding only after asking, with the version it read', async () => {
    const api = await open(true);

    await userEvent.click(await screen.findByRole('button', { name: /End holding/ }));
    expect(screen.getByRole('dialog')).toHaveAccessibleName(
      'End the holding of Faris Invented today?',
    );
    expect(sent(api, updateHolderRoute)).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(sent(api, updateHolderRoute)).toMatchObject([
      { params: { positionId: id(100), holderId: id(200) }, ifMatch: 3 },
    ]);
  });
});

describe('a seat of a foreman', () => {
  it('offers_only_people_who_sign_in', async () => {
    const user = userEvent.setup();
    const foreman = {
      ...vacant,
      id: id(102),
      roleCode: 'foreman',
      roleNameEn: 'Foreman',
      contactAllowed: false,
    };
    const data = chart(true);
    const [first, ...others] = data.companies;
    if (!first) throw new Error('No company.');
    const client = {
      call: () =>
        Promise.resolve({
          status: 200,
          data: { ...data, companies: [{ ...first, seats: [foreman] }, ...others] },
        }),
    };
    await renderApp({ path, permissions: ['org_chart:view'], apiClient: client as never });
    await user.click(await screen.findByRole('button', { name: /Put a person.*Foreman/ }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByRole('option', { name: /contact/i })).not.toBeInTheDocument();
  });
});
