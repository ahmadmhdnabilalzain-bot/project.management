import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { ShowcaseMenuProps } from '../../config/showcase-shell';
import { cx } from '../../components/ui/class-names';
import { ensureNamespace } from '../../i18n/lazy-namespace';
import { DEFAULT_LANGUAGE, isLanguage } from '../../i18n/resources';
import { useIsModuleEnabled } from '../../shell/module-switches';
import { useProjectId } from '../../shell/use-project-id';
import { AREAS, pagesFor } from './areas';
import type { Area } from './define-area';
import { showcaseStrings } from './locales';
import { showcaseHref } from './ui/record-link';
import { useViewer } from './viewer';

const linkClass =
  'flex min-h-11 items-center gap-3 rounded-control px-3 py-2 font-medium text-text-muted hover:bg-surface-2 hover:text-text aria-[current=page]:bg-accent-soft aria-[current=page]:text-accent-text';

/** One group per area in the side menu, open for the area in view. */
export function ShowcaseMenu({
  isCollapsed,
  onNavigate,
  areas = AREAS,
}: ShowcaseMenuProps & { readonly areas?: readonly Area[] }) {
  const { i18n } = useTranslation();
  ensureNamespace(i18n, 'showcase', showcaseStrings);
  const { t } = useTranslation('showcase');
  const projectId = useProjectId();
  const viewer = useViewer();
  const isEnabled = useIsModuleEnabled();
  if (!projectId || !viewer) return null;
  const language = isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LANGUAGE;
  const groups = areas
    .filter((area) => isEnabled(area.moduleId))
    .map((area) => ({ area, pages: pagesFor(area, viewer) }))
    .filter(({ pages }) => pages.length > 0);
  if (groups.length === 0) return null;

  return (
    <li className="border-t border-divider pt-1">
      <ul className="flex flex-col gap-1" aria-label={t('menu')}>
        {groups.map(({ area, pages }) => {
          const Icon = area.icon;
          const title = area.title[language];
          const root = showcaseHref(projectId, `${area.id}/`);
          const isHere = window.location.pathname.startsWith(root);
          const [first] = pages;
          if (isCollapsed) {
            return (
              <li key={area.id}>
                <Link
                  to={showcaseHref(projectId, `${area.id}/${first?.slug ?? ''}`)}
                  className={linkClass}
                  title={title}
                  onClick={onNavigate}
                >
                  <Icon className="size-5 shrink-0" />
                  <span className="sr-only">{title}</span>
                </Link>
              </li>
            );
          }
          return (
            <li key={area.id}>
              <details open={isHere}>
                <summary className={cx(linkClass, 'cursor-pointer', isHere && 'text-text')}>
                  <Icon className="size-5 shrink-0" />
                  <span>{title}</span>
                </summary>
                <ul className="ms-8 flex flex-col">
                  {pages.map((page) => (
                    <li key={page.slug}>
                      <Link
                        to={showcaseHref(projectId, `${area.id}/${page.slug}`)}
                        className={cx(linkClass, 'font-normal')}
                        onClick={onNavigate}
                      >
                        {page.title[language]}
                      </Link>
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          );
        })}
      </ul>
    </li>
  );
}
