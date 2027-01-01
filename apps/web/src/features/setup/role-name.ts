import { useTranslation } from 'react-i18next';
import en from '../../locales/en/setup.json';

type SeatRole = keyof typeof en.seatRoles;
const isNamed = (key: string): key is SeatRole => Object.hasOwn(en.seatRoles, key);

/** A project role in words. A role newer than this build shows its key. */
export function useRoleName(): (roleKey: string) => string {
  const { t } = useTranslation('setup');
  return (roleKey) => (isNamed(roleKey) ? t(`seatRoles.${roleKey}`) : roleKey);
}
