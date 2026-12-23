import { BLOCKER_STATUSES, type BlockerDirectory } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui';
import { useNames } from './names';
import type { RegisterView } from './register-view';

/** Who has to act, the trade, the place, what is overdue. Every choice is kept in the address. */
export function FilterBar({
  view,
  directory,
  onChange,
}: {
  readonly view: RegisterView;
  readonly directory: BlockerDirectory | undefined;
  readonly onChange: (next: RegisterView) => void;
}) {
  const { t } = useTranslation('blockers');
  const names = useNames(directory);
  const set = (change: Partial<Record<keyof RegisterView, string | boolean | undefined>>) => {
    onChange({ ...view, ...change } as RegisterView);
  };
  const chosen = (value: string) => (value === '' ? undefined : value);

  return (
    <div
      role="group"
      aria-label={t('filter.label')}
      className="mb-4 grid grid-cols-2 items-end gap-3 md:grid-cols-3 xl:flex xl:flex-wrap"
    >
      <Select
        label={t('filter.who')}
        value={view.who ?? ''}
        onChange={(event) => {
          set({ who: chosen(event.target.value) });
        }}
        options={[
          { value: '', label: t('filter.anyone') },
          { value: 'us', label: t('filter.us') },
          { value: 'them', label: t('filter.them') },
          ...(directory?.companies ?? []).map((one) => ({
            value: one.organisationId,
            label: names.pick(one),
          })),
        ]}
      />
      <Select
        label={t('filter.status')}
        value={view.status ?? 'open'}
        onChange={(event) => {
          set({ status: event.target.value === 'open' ? undefined : event.target.value });
        }}
        options={[
          ...BLOCKER_STATUSES.map((value) => ({ value, label: t(`status.${value}`) })),
          { value: 'all', label: t('filter.allStatuses') },
        ]}
      />
      <Select
        label={t('filter.trade')}
        value={view.trade ?? ''}
        onChange={(event) => {
          set({ trade: chosen(event.target.value) });
        }}
        options={[
          { value: '', label: t('filter.anyTrade') },
          ...(directory?.disciplines ?? []).map((code) => ({
            value: code,
            label: names.trade(code),
          })),
        ]}
      />
      <Select
        label={t('filter.place')}
        value={view.place ?? ''}
        onChange={(event) => {
          set({ place: chosen(event.target.value) });
        }}
        options={[
          { value: '', label: t('filter.anyPlace') },
          ...(directory?.locations ?? []).map((one) => ({
            value: one.id,
            label: names.place(one.id),
          })),
        ]}
      />
      {(directory?.activities.length ?? 0) > 0 && (
        <Select
          label={t('filter.activity')}
          value={view.activity ?? ''}
          onChange={(event) => {
            set({ activity: chosen(event.target.value) });
          }}
          options={[
            { value: '', label: t('filter.anyActivity') },
            ...(directory?.activities ?? []).map((one) => ({
              value: one.id,
              label: names.activity(one.id),
            })),
          ]}
        />
      )}
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          className="size-5 accent-accent"
          checked={view.late === true}
          onChange={(event) => {
            set({ late: event.target.checked ? true : undefined });
          }}
        />
        {t('filter.late')}
      </label>
    </div>
  );
}
