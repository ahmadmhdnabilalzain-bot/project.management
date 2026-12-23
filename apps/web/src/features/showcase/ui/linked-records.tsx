import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DEFAULT_LANGUAGE, isLanguage } from '../../../i18n/resources';
import { AREAS, pagesFor } from '../areas';
import type { Area, LinkedRecord, RecordLink as Edge } from '../define-area';
import { useViewer, type Viewer } from '../viewer';
import { RecordLink } from './record-link';

/** The records linked to `ref`, from either end, whose page the viewer may open. */
export function linkedTo(
  ref: string,
  edges: readonly Edge[],
  viewer: Viewer,
  areas: readonly Area[],
): readonly LinkedRecord[] {
  const canOpen = (record: LinkedRecord) => {
    const [areaId, slug] = record.ref.split('/');
    const area = areas.find((a) => a.id === areaId);
    return area !== undefined && pagesFor(area, viewer).some((page) => page.slug === slug);
  };
  const found = edges.flatMap(({ from, to }) =>
    from.ref === ref ? [to] : to.ref === ref ? [from] : [],
  );
  return [...new Map(found.map((record) => [record.ref, record])).values()].filter(canOpen);
}

/** "Linked records" of a detail page: what every area says is linked to this one. */
export function LinkedRecords({
  refId,
  areas = AREAS,
}: {
  readonly refId: string;
  readonly areas?: readonly Area[];
}) {
  const { t, i18n } = useTranslation('showcase');
  const viewer = useViewer();
  const side = viewer?.side;
  const partyType = viewer?.partyType;
  const companyId = viewer?.companyId;
  const [records, setRecords] = useState<readonly LinkedRecord[]>([]);
  useEffect(() => {
    if (!side || !partyType) return;
    let isCurrent = true;
    const who: Viewer = { side, partyType, companyId };
    void Promise.all(areas.map((area) => area.links?.(who) ?? Promise.resolve([]))).then(
      (edges) => {
        if (isCurrent) setRecords(linkedTo(refId, edges.flat(), who, areas));
      },
    );
    return () => {
      isCurrent = false;
    };
  }, [refId, areas, side, partyType, companyId]);

  if (records.length === 0) return null;
  const language = isLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : DEFAULT_LANGUAGE;
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{t('linked')}</h2>
      <ul className="flex flex-col gap-1">
        {records.map((record) => (
          <li key={record.ref} className="[&>a]:whitespace-normal">
            <RecordLink to={record.ref}>{record.title[language]}</RecordLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
