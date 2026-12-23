/** Meetings and their actions, what was sent to whom, requests, decisions, handover, calendar. */
import { InboxIcon } from '../../../components/ui/icons';
import { defineArea } from '../define-area';

export const area = defineArea({
  id: 'communication',
  order: 70,
  moduleId: 'site',
  icon: InboxIcon,
  title: { en: 'Communication', ar: 'التواصل' },
  pages: [
    {
      slug: 'minutes',
      icon: 'minutes',
      title: { en: 'Weekly meeting minutes', ar: 'محاضر الاجتماع الأسبوعي' },
      load: () => import('./minutes-page').then((m) => m.MinutesPage),
    },
    {
      slug: 'actions',
      icon: 'tasks',
      title: { en: 'Actions register', ar: 'سجل الإجراءات' },
      load: () => import('./actions-page').then((m) => m.ActionsPage),
    },
    {
      slug: 'sent',
      icon: 'send',
      title: { en: 'Sent to subcontractors', ar: 'المرسل إلى المقاولين من الباطن' },
      load: () => import('./sent-page').then((m) => m.SentPage),
    },
    {
      slug: 'rfis',
      icon: 'question',
      title: { en: 'Requests for information', ar: 'طلبات المعلومات' },
      load: () => import('./rfis-page').then((m) => m.RfisPage),
    },
    {
      slug: 'transmittals',
      icon: 'transmittal',
      title: { en: 'Transmittals', ar: 'مذكرات الإرسال' },
      load: () => import('./transmittals-page').then((m) => m.TransmittalsPage),
    },
    {
      slug: 'letters',
      icon: 'letter',
      title: { en: 'Letters and notices', ar: 'الخطابات والإشعارات' },
      load: () => import('./letters-page').then((m) => m.LettersPage),
    },
    {
      slug: 'decisions',
      icon: 'gavel',
      title: { en: 'Client decisions', ar: 'قرارات المالك' },
      load: () => import('./decisions-page').then((m) => m.DecisionsPage),
    },
    {
      slug: 'handover',
      icon: 'handover',
      title: { en: 'Handover', ar: 'التسليم' },
      load: () => import('./handover-page').then((m) => m.HandoverPage),
    },
    {
      slug: 'calendar',
      icon: 'calendar',
      title: { en: 'Project calendar', ar: 'تقويم المشروع' },
      load: () => import('./calendar-page').then((m) => m.CalendarPage),
    },
  ],
});
