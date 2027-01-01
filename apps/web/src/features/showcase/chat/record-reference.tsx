import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useProjectId } from '../../../shell/use-project-id';
import { AREAS, pagesFor } from '../areas';
import type { Area } from '../define-area';
import { RecordLink } from '../ui';
import { useViewer, type Viewer } from '../viewer';
import type { RecordOfChat } from './records';

/** Whether the showcase has this page for this person. */
function canOpen(ref: string, viewer: Viewer, areas: readonly Area[]): boolean {
  const [areaId, slug] = ref.split('/');
  const area = areas.find((a) => a.id === areaId);
  return area !== undefined && pagesFor(area, viewer).some((p) => p.slug === slug);
}

const linkClass = 'text-accent-text underline';

/** The record of a conversation: a link where there is a screen to open, plain words otherwise. */
export function RecordReference({ record }: { readonly record: RecordOfChat }) {
  const { t, i18n } = useTranslation('showcase-chat');
  const viewer = useViewer();
  const projectId = useProjectId() ?? '';
  const label = (
    <>
      {record.number && (
        <bdi dir="ltr" className="whitespace-nowrap">
          {record.number}
        </bdi>
      )}
      {record.number && ' · '}
      <bdi>{i18n.resolvedLanguage === 'ar' ? (record.titleAr ?? record.title) : record.title}</bdi>
    </>
  );
  const { target } = record;
  const base = `/projects/${encodeURIComponent(projectId)}/document-control`;
  return (
    <p className="text-sm">
      <span className="text-text-muted">{t(`record.${record.kind}`)}: </span>
      {target?.screen === 'submittals' || target?.screen === 'drawings' ? (
        <Link
          to={target.screen === 'submittals' ? `${base}/submittals` : base}
          search={() =>
            target.screen === 'submittals'
              ? { view: 'all', q: target.search }
              : { q: target.search }
          }
          className={linkClass}
        >
          {label}
        </Link>
      ) : target?.screen === 'showcase' && viewer && canOpen(target.ref, viewer, AREAS) ? (
        <RecordLink to={target.ref}>{label}</RecordLink>
      ) : (
        label
      )}
    </p>
  );
}
