import { DECIDING_PARTY_CLASSES, MINUTE_ITEM_KINDS } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Button, Select, TextArea, TextField } from '../../components/ui';
import { Checkbox } from './checkbox';
import { type Draft, type ItemForm, type ItemKind, missingOf, type Side } from './draft-model';
import { useCompanyName } from './meeting-text';

interface Props {
  readonly number: number;
  readonly item: ItemForm;
  readonly draft: Draft;
  /** Whether what is missing is to be said, once the person tried to save. */
  readonly isChecked: boolean;
  readonly onChange: (item: ItemForm) => void;
  readonly onRemove: () => void;
}

/** One item of the draft, with what an action asks of a company. */
export function MinuteItemForm({ number, item, draft, isChecked, onChange, onRemove }: Props) {
  const { t } = useTranslation('meetings');
  const companyName = useCompanyName();
  const set = (change: Partial<ItemForm>) => {
    onChange({ ...item, ...change });
  };
  const missing = isChecked ? missingOf(item) : [];
  const required = (field: (typeof missing)[number]) =>
    missing.includes(field) ? t('formError.required') : undefined;
  const companies = draft.companies.map((company) => ({
    value: company.organisationId,
    label: company.hasLogin
      ? companyName(company.name)
      : t('minutes.noLogin', { company: companyName(company.name) }),
  }));
  const people = draft.people.filter((person) => person.organisationId === item.company);

  return (
    <fieldset data-minute-item className="flex flex-col gap-3 border-t border-divider py-4">
      <legend className="sr-only">{t('minutes.itemNumber', { number })}</legend>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Select
          label={t('minutes.kindOf', { number })}
          value={item.kind}
          options={MINUTE_ITEM_KINDS.map((kind) => ({
            value: kind,
            label: t(`minutes.kind.${kind}`),
          }))}
          onChange={(event) => {
            set({ kind: event.target.value as ItemKind });
          }}
        />
        <Button variant="quiet" onClick={onRemove}>
          {t('minutes.remove', { number })}
        </Button>
      </div>
      <TextArea
        label={t(item.arabic === null ? 'minutes.text' : 'minutes.textEn')}
        value={item.text}
        maxLength={500}
        required
        dir="auto"
        error={required('text')}
        onChange={(event) => {
          set({ text: event.target.value });
        }}
      />
      {item.arabic !== null && (
        <TextArea
          label={t('minutes.textAr')}
          value={item.arabic}
          maxLength={500}
          dir="rtl"
          lang="ar"
          onChange={(event) => {
            set({ arabic: event.target.value });
          }}
        />
      )}
      {item.kind === 'decision' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label={t('minutes.side')}
            value={item.side}
            placeholder={t('minutes.choose')}
            error={required('side')}
            options={DECIDING_PARTY_CLASSES.map((side) => ({
              value: side,
              label: t(`minutes.sides.${side}`),
            }))}
            onChange={(event) => {
              set({ side: event.target.value as Side | '' });
            }}
          />
          <Checkbox
            label={t('minutes.contractual')}
            isChecked={item.contractual}
            onChange={(contractual) => {
              set({ contractual });
            }}
          />
        </div>
      )}
      {item.kind === 'action' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label={t('minutes.company')}
            value={item.company}
            placeholder={t('minutes.choose')}
            error={required('company')}
            options={companies}
            onChange={(event) => {
              set({ company: event.target.value, person: '' });
            }}
          />
          <Select
            label={t('minutes.person')}
            value={item.person}
            placeholder={t('minutes.anyone')}
            options={people.map((person) => ({ value: person.userId, label: person.name }))}
            disabled={people.length === 0}
            onChange={(event) => {
              set({ person: event.target.value });
            }}
          />
          <TextField
            type="date"
            label={t('minutes.dueOn')}
            value={item.dueOn}
            error={required('dueOn')}
            onChange={(event) => {
              set({ dueOn: event.target.value });
            }}
          />
          <TextField
            type="date"
            label={t('minutes.checkOn')}
            hint={t('minutes.checkOnHint')}
            value={item.checkOn}
            min={item.dueOn}
            onChange={(event) => {
              set({ checkOn: event.target.value });
            }}
          />
          <Select
            label={t('minutes.checker')}
            value={item.checker}
            placeholder={t('minutes.us')}
            options={companies.filter((_, at) => draft.companies[at]?.hasLogin)}
            onChange={(event) => {
              set({ checker: event.target.value });
            }}
          />
        </div>
      )}
      <Checkbox
        label={t('minutes.restricted')}
        isChecked={item.restricted}
        onChange={(restricted) => {
          set({ restricted });
        }}
      />
      {item.restricted && (
        <div role="group" aria-label={t('minutes.tagged')} className="flex flex-col ps-8">
          <p className="text-sm text-text-muted">{t('minutes.tagged')}</p>
          {draft.companies
            .filter((company) => company.hasLogin)
            .map((company) => (
              <Checkbox
                key={company.organisationId}
                label={<bdi>{companyName(company.name)}</bdi>}
                isChecked={item.tagged.includes(company.organisationId)}
                onChange={(isOn) => {
                  set({
                    tagged: isOn
                      ? [...item.tagged, company.organisationId]
                      : item.tagged.filter((id) => id !== company.organisationId),
                  });
                }}
              />
            ))}
        </div>
      )}
    </fieldset>
  );
}
