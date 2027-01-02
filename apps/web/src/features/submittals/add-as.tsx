import type { SubmittalDetail, SubmittalFileRole } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { Select } from '../../components/ui';
import { FILE_ROLES_OF_KIND, fileRoleKey } from './file-roles';

/** For an uploaded file that is not part of the submittal: say what it is, and it becomes part. */
export function AddAs({
  submittal,
  isBusy,
  onAdd,
}: {
  readonly submittal: SubmittalDetail;
  readonly isBusy: boolean;
  readonly onAdd: (role: SubmittalFileRole) => void;
}) {
  const { t } = useTranslation('document-control');
  const roles = FILE_ROLES_OF_KIND[submittal.kind];
  return (
    <Select
      label={t('submittals.files.addAs')}
      isLabelHidden
      placeholder={t('submittals.files.addAs')}
      options={roles.map((value) => ({ value, label: t(fileRoleKey(submittal.kind, value)) }))}
      value=""
      disabled={isBusy}
      onChange={(event) => {
        const role = roles.find((value) => value === event.target.value);
        if (role) onAdd(role);
      }}
    />
  );
}
