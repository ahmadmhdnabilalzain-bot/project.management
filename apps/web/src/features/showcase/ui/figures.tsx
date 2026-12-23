import { Card } from '../../../components/ui/card';
import { KpiTile, type KpiTileProps } from '../../../components/widgets/kpi-tile';

/** The few numbers a page leads with. Not a wall of cards: one frame, one row. */
export function Figures({ tiles }: { readonly tiles: readonly KpiTileProps[] }) {
  return (
    <Card>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {tiles.map((tile) => (
          <KpiTile key={tile.label} {...tile} />
        ))}
      </div>
    </Card>
  );
}
