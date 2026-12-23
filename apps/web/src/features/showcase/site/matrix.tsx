/** Progress by floor and trade: actual over planned in each cell. */
import { cx } from '../../../components/ui/class-names';
import { matrix, TRADE_GROUP_IDS } from './model/programme';
import type { Site } from './page';

export function Matrix({ site }: { readonly site: Site }) {
  const { t, activities, percent } = site;
  const rows = matrix(activities);
  const head = 'border-b border-divider-strong px-2 py-2 text-xs font-medium text-text-muted';
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-medium">{t('progress.matrix')}</h2>
      <p className="text-sm text-text-muted">{t('progress.matrixHelp')}</p>
      <div
        tabIndex={0}
        role="region"
        aria-label={t('progress.matrix')}
        className="relative overflow-x-auto rounded-card border border-card-line bg-surface shadow-elev-1"
      >
        <table className="w-full min-w-3xl border-collapse text-sm">
          <thead>
            <tr>
              <th scope="col" className={cx(head, 'sticky start-0 bg-surface text-start')}>
                {t('activity.floor')}
              </th>
              {TRADE_GROUP_IDS.map((group) => (
                <th key={group} scope="col" className={cx(head, 'text-end align-bottom')}>
                  {t(`group.${group}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.floor} className="border-b border-divider last:border-b-0">
                <th
                  scope="row"
                  className="sticky start-0 whitespace-nowrap bg-surface px-2 py-1 text-start font-medium"
                >
                  {t(`floor.${row.floor}`)}
                </th>
                {row.cells.map(({ group, progress }) => {
                  if (!progress) return <td key={group} />;
                  const isBehind = progress.actual < progress.planned - 0.5;
                  const isDone = progress.actual > 99.5;
                  if (progress.planned === 0 && progress.actual === 0) {
                    return (
                      <td key={group} className="px-2 py-1 text-end text-text-muted">
                        <span aria-hidden="true">–</span>
                        <span className="sr-only">{t('progress.notDue')}</span>
                      </td>
                    );
                  }
                  return (
                    <td
                      key={group}
                      className={cx(
                        'whitespace-nowrap px-2 py-1 text-end',
                        isBehind && 'bg-attention-tint text-attention',
                        isDone && 'bg-positive-tint text-positive',
                      )}
                    >
                      <span className="sr-only">
                        {t('progress.matrixCell', {
                          actual: percent(progress.actual, 0),
                          planned: percent(progress.planned, 0),
                        })}
                        {isBehind && ` ${t('progress.behind')}`}
                      </span>
                      <span aria-hidden="true" className="block leading-tight">
                        <span className="font-medium">{percent(progress.actual, 0)}</span>
                        <span className="block text-xs">
                          {t('progress.of', { planned: percent(progress.planned, 0) })}
                        </span>
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
