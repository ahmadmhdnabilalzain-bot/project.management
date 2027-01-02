import { FormTemplateIcon } from '../../components/ui';
import { NAV_ORDER, type NavEntry } from '../../shell/nav-registry';

export const navEntry: NavEntry = {
  id: 'form-templates',
  moduleId: 'forms',
  labelKey: 'nav.formTemplates',
  icon: FormTemplateIcon,
  to: '/form-templates',
  scope: 'app',
  companyPermission: 'form_template:create',
  order: NAV_ORDER.system - 2,
};
