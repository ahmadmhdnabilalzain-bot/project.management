import { CORRESPONDENCE_KINDS, CORRESPONDENCE_STATES } from '@pm/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui';
import { readView, type RegisterView } from './register-view';

/** Narrows the whole log; each choice is part of the address. */
export function RegisterFilters({ view }: { readonly view: RegisterView }) {
  const { t } = useTranslation('document-control');
  const navigate = useNavigate();
  const choose = (change: Record<string, string>) => {
    const search = readView({ ...view, view: 'all', ...change });
    void navigate({ to: '.', search, replace: true });
  };
  return (
    <div className="mb-4 grid gap-3 sm:grid-cols-3 lg:max-w-3xl">
      <Select
        label={t('correspondence.field.kind')}
        placeholder={t('correspondence.anyKind')}
        options={CORRESPONDENCE_KINDS.map((kind) => ({
          value: kind,
          label: t(`correspondence.kind.${kind}`),
        }))}
        value={view.kind ?? ''}
        onChange={(event) => {
          choose({ kind: event.target.value });
        }}
      />
      <Select
        label={t('correspondence.column.state')}
        placeholder={t('correspondence.anyState')}
        options={CORRESPONDENCE_STATES.map((state) => ({
          value: state,
          label: t(`correspondence.state.${state}`),
        }))}
        value={view.state ?? ''}
        onChange={(event) => {
          choose({ state: event.target.value });
        }}
      />
      <Select
        label={t('correspondence.effect')}
        placeholder={t('correspondence.anyEffect')}
        options={[
          { value: 'cost', label: t('correspondence.effectCost') },
          { value: 'time', label: t('correspondence.effectTime') },
        ]}
        value={view.effect ?? ''}
        onChange={(event) => {
          choose({ effect: event.target.value });
        }}
      />
    </div>
  );
}
