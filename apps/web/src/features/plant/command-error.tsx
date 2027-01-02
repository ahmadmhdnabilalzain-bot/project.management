import { PLANT_PROBLEM_CODES, PROBLEM_CODES, type PlantProblemCode } from '@pm/contracts';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../api/errors';
import { isTransient } from '../../api/query-client';
import { ErrorState } from '../../components/ui';

/** The server said no. Anything else leaves open whether the change was made. */
const isRefused = (error: unknown): error is ApiError =>
  error instanceof ApiError &&
  !isTransient(error) &&
  error.code !== PROBLEM_CODES.idempotencyInProgress &&
  error.status !== undefined &&
  error.status >= 400;

/** The record moved on: asking again with what the form started from cannot succeed. */
export const isOvertaken = (error: unknown): boolean =>
  isRefused(error) && error.code === PROBLEM_CODES.staleVersion;

const PLANT_CODES = new Set<string>(Object.values(PLANT_PROBLEM_CODES));
const isPlantCode = (code: string): code is PlantProblemCode => PLANT_CODES.has(code);

export function CommandError({ error }: { readonly error: unknown }) {
  const { t } = useTranslation('plant');
  const words = () => {
    if (!isRefused(error)) {
      return { title: t('command.unconfirmed'), body: t('command.unconfirmedBody') };
    }
    const title = t('command.failed');
    if (isOvertaken(error)) return { title, body: t('command.overtaken') };
    if (error.code === PROBLEM_CODES.moneyInText) return { title, body: t('command.money') };
    if (isPlantCode(error.code)) return { title, body: t(`command.code.${error.code}`) };
    return { title, body: t('command.refused') };
  };
  const { title, body } = words();
  return <ErrorState title={title} description={body} error={error} headingLevel={3} />;
}
