import { useId, type ReactNode, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dialog } from '../../components/ui';
import { CommandError, isOvertaken } from './command-error';

/** A dialog with one form. Mounted only while open, so it starts from the record as it is then. */
export function FormDialog(props: {
  readonly title: string;
  readonly submitLabel: string;
  readonly onClose: () => void;
  readonly onSubmit: () => void;
  readonly isSaving: boolean;
  /** Why the last attempt was not saved. */
  readonly error: unknown;
  /** A second, destructive action of the dialog. */
  readonly extra?: ReactNode;
  readonly size?: 'normal' | 'wide';
  /** Something typed is held outside the fields, such as rows that were removed. */
  readonly hasEntries?: boolean;
  readonly children: ReactNode;
}) {
  const { t } = useTranslation('boq');
  const form = useId();
  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    props.onSubmit();
  };
  return (
    <Dialog
      isOpen
      title={props.title}
      onClose={props.onClose}
      {...(props.size ? { size: props.size } : {})}
      {...(props.hasEntries === undefined ? {} : { hasEntries: props.hasEntries })}
      footer={
        <>
          {props.extra}
          <Button variant="secondary" onClick={props.onClose}>
            {t('form.cancel')}
          </Button>
          <Button
            type="submit"
            form={form}
            isLoading={props.isSaving}
            disabled={isOvertaken(props.error)}
          >
            {props.submitLabel}
          </Button>
        </>
      }
    >
      <form id={form} noValidate onSubmit={submit} className="flex flex-col gap-3">
        {props.error !== null && props.error !== undefined && <CommandError error={props.error} />}
        {props.children}
      </form>
    </Dialog>
  );
}
