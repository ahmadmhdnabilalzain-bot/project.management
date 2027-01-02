import { withNamespace } from '../../i18n/lazy-namespace';
import arPhone from '../../locales/ar/phone.json';
import enPhone from '../../locales/en/phone.json';
import { ConnectPhone } from './connect-phone';

/** Loaded when the account menu is opened, so none of it is in the first download. */
export const PhoneMenuEntry = withNamespace('phone', { en: enPhone, ar: arPhone }, ConnectPhone);
