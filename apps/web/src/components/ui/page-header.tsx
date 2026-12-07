import { Link, type LinkProps } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronIcon } from './icons';

export interface BreadcrumbItem {
  readonly label: string;
  /** Omit on the current page: it renders as text with `aria-current="page"`. */
  readonly to?: LinkProps['to'];
}

export interface PageHeaderProps {
  /** The page's single `<h1>`. */
  readonly title: string;
  readonly description?: string;
  readonly breadcrumbs?: readonly BreadcrumbItem[];
  /** Page-level actions, such as a primary Button. They wrap below the title on narrow screens. */
  readonly actions?: ReactNode;
}

export function PageHeader({ title, description, breadcrumbs, actions }: PageHeaderProps) {
  const { t } = useTranslation('ui');
  return (
    <header className="mb-6 flex flex-col gap-2">
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav aria-label={t('breadcrumb')}>
          <ol className="flex flex-wrap items-center gap-1 text-sm text-ink-muted">
            {breadcrumbs.map((item, index) => (
              <li key={`${String(index)}-${item.label}`} className="flex items-center gap-1">
                {index > 0 && <ChevronIcon className="size-4 shrink-0 rtl:-scale-x-100" />}
                {item.to ? (
                  <Link to={item.to} className="underline hover:text-ink">
                    {item.label}
                  </Link>
                ) : (
                  <span aria-current="page">{item.label}</span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">{title}</h1>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {description && <p className="text-ink-muted">{description}</p>}
    </header>
  );
}
