/** What every operation reads first, and the machine as it stands after one. */
import type { PlantAssetDetail } from '@pm/contracts';
import { dubaiDateOf } from '../../platform/calendar/civil-date.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';
import type { Clock } from '../../platform/events/clock.js';
import type { PlantAccess, PlantCaller } from './plant.access.js';
import { PlantCompanies } from './plant.companies.js';
import { describeDetail, type DescribeContext } from './plant.describe.js';
import { plantNotFound } from './plant.errors.js';
import * as repository from './plant.repository.js';

export class PlantReader {
  constructor(
    private readonly access: Pick<PlantAccess, 'may'>,
    private readonly clock: Clock,
  ) {}

  async context(tx: TenantTransaction, caller: PlantCaller): Promise<DescribeContext> {
    const companies = await PlantCompanies.of(tx, caller.projectId);
    const rows = await repository.listLocations(tx, caller.projectId);
    return {
      caller,
      access: this.access,
      companies,
      // Removed places stay readable: a machine's history names them.
      locations: new Map(rows.map(({ removed: _removed, ...location }) => [location.id, location])),
      today: dubaiDateOf(this.clock.now()),
    };
  }

  async detail(
    tx: TenantTransaction,
    caller: PlantCaller,
    assetId: string,
  ): Promise<PlantAssetDetail> {
    const asset = await repository.findAsset(tx, assetId);
    if (asset === undefined) throw plantNotFound();
    const certificates = await repository.certificatesOf(tx, [asset.id]);
    const moves = await repository.movesOf(tx, asset.id);
    return describeDetail(asset, certificates, moves, await this.context(tx, caller));
  }
}
