import { withNamespace } from '../../../i18n/lazy-namespace';
import { systemsStrings } from './locales';
import { SystemsPage } from './systems-page';

export const Systems = withNamespace('showcase-systems', systemsStrings, SystemsPage);
