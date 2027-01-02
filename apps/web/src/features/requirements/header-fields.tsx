import { useTranslation } from 'react-i18next';
import { ErrorState, Select, TextField } from '../../components/ui';
import { useSignedInUser } from '../auth/session-context';
import type { FieldErrors } from './model';
import { useSpecSections } from './queries';
import { ltr, useDisciplineOptions, usePick } from './requirement-text';

export interface HeaderValues {
  readonly nameEn: string;
  readonly nameAr: string;
  readonly disciplineCode: string;
  readonly specSectionId: string;
}

/** The names, the trade and the section of a system: asked when it starts, changed with its draft. */
export function HeaderFields({
  projectId,
  values,
  errors,
  onChange,
}: {
  readonly projectId: string;
  readonly values: HeaderValues;
  readonly errors: FieldErrors;
  readonly onChange: (changes: Partial<HeaderValues>) => void;
}) {
  const { t } = useTranslation('document-control');
  const user = useSignedInUser();
  const pick = usePick();
  const sections = useSpecSections(user, projectId);
  const disciplines = useDisciplineOptions(values.disciplineCode);
  const error = (field: keyof HeaderValues) => {
    const found = errors.get(field);
    return found === undefined ? undefined : t(`requirements.error.${found}`);
  };
  // A retired section is offered only to the draft that already names it.
  const offered = (sections.data ?? []).filter(
    (section) => section.status === 'active' || section.id === values.specSectionId,
  );

  return (
    <>
      <TextField
        label={t('requirements.field.nameEn')}
        required
        dir="ltr"
        maxLength={200}
        value={values.nameEn}
        error={error('nameEn')}
        onChange={(event) => {
          onChange({ nameEn: event.target.value });
        }}
      />
      <TextField
        label={t('requirements.field.nameAr')}
        required
        dir="rtl"
        lang="ar"
        maxLength={200}
        value={values.nameAr}
        error={error('nameAr')}
        onChange={(event) => {
          onChange({ nameAr: event.target.value });
        }}
      />
      <Select
        label={t('requirements.field.discipline')}
        required
        placeholder={t('requirements.field.choose')}
        options={disciplines}
        value={values.disciplineCode}
        error={error('disciplineCode')}
        onChange={(event) => {
          onChange({ disciplineCode: event.target.value });
        }}
      />
      {sections.error && <ErrorState error={sections.error} headingLevel={3} />}
      <Select
        label={t('requirements.field.section')}
        required
        placeholder={t('requirements.field.choose')}
        hint={sections.data?.length === 0 ? t('requirements.field.noSections') : undefined}
        options={offered.map((section) => ({
          value: section.id,
          label: `${ltr(section.sectionNo)} ${pick({
            en: section.titleEn,
            ar: section.titleAr ?? section.titleEn,
          })}`,
        }))}
        value={values.specSectionId}
        error={error('specSectionId')}
        onChange={(event) => {
          onChange({ specSectionId: event.target.value });
        }}
      />
    </>
  );
}
