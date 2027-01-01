import { Card } from '../../../components/ui/card';
import { KpiTile, type KpiTileProps } from '../../../components/widgets/kpi-tile';

/** The few numbers a page leads with. Not a wall of cards: one frame, one row. */
export function Figures({ tiles }: { readonly tiles: readonly KpiTileProps[] }) {
  return (
    <Card>
      {/* Columns by the room the frame has, not the window's: beside the menu a window of
          1100 px holds two amounts in a row, not four. */}
      <div className="@container">
        <div className="grid gap-4 @md:grid-cols-2 @5xl:grid-cols-4">
          {tiles.map((tile) => (
            <KpiTile key={tile.label} {...tile} />
          ))}
        </div>
      </div>
    </Card>
  );
}
