import { HintIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'ai-hints',
  moduleId: 'hints',
  // The area carries its own words: they stay out of the first download's locale files.
  label: { en: 'AI hints', ar: 'تلميحات الذكاء الاصطناعي' },
  icon: HintIcon,
  to: '/ai-hints',
  scope: 'app',
  companyPermission: 'hint_settings:view',
  order: NAV_ORDER.system - 2,
};
