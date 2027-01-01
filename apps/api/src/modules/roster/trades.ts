import { eq } from 'drizzle-orm';
import { trades } from './roster.schema.js';
import type { TenantTransaction } from '../../platform/database/tenant-transaction.js';

/** The site trades a new installation starts with. Arabic names are drafts, unreviewed. */
export const SEED_TRADES = [
  { code: 'carpenter', nameEn: 'Carpenter', nameAr: 'نجار' },
  { code: 'ceiling_fixer', nameEn: 'Ceiling fixer', nameAr: 'فني أسقف مستعارة' },
  { code: 'duct_fabricator', nameEn: 'Duct fabricator', nameAr: 'فني تصنيع مجاري الهواء' },
  { code: 'electrician', nameEn: 'Electrician', nameAr: 'كهربائي' },
  {
    code: 'fire_systems_technician',
    nameEn: 'Fire systems technician',
    nameAr: 'فني أنظمة الحريق',
  },
  { code: 'general_labourer', nameEn: 'General labourer', nameAr: 'عامل عام' },
  { code: 'glazing_installer', nameEn: 'Glazing installer', nameAr: 'فني تركيب الزجاج' },
  { code: 'hvac_technician', nameEn: 'HVAC technician', nameAr: 'فني تكييف وتهوية' },
  { code: 'lift_installer', nameEn: 'Lift installer', nameAr: 'فني تركيب المصاعد' },
  { code: 'mason', nameEn: 'Mason', nameAr: 'بناء' },
  { code: 'mewp_operator', nameEn: 'MEWP operator', nameAr: 'مشغل منصة رفع' },
  { code: 'pipefitter', nameEn: 'Pipefitter', nameAr: 'فني تمديد الأنابيب' },
  { code: 'plumber', nameEn: 'Plumber', nameAr: 'سباك' },
  { code: 'rigger', nameEn: 'Rigger', nameAr: 'عامل ربط الأحمال' },
  { code: 'steel_fixer', nameEn: 'Steel fixer', nameAr: 'حداد تسليح' },
  { code: 'tower_crane_operator', nameEn: 'Tower crane operator', nameAr: 'مشغل رافعة برجية' },
  { code: 'waterproofing_applicator', nameEn: 'Waterproofing applicator', nameAr: 'فني عزل مائي' },
] as const;

export type SeedTradeCode = (typeof SEED_TRADES)[number]['code'];

/**
 * First fill of a tenant's trades, on a provisioning connection (the runtime role only reads them).
 * Running it again adds what is missing and never changes a row the tenant has edited.
 * Returns how many were added.
 */
export async function seedTrades(
  transaction: TenantTransaction,
  tenantId: string,
): Promise<number> {
  const added = await transaction
    .insert(trades)
    .values(SEED_TRADES.map((trade) => ({ tenantId, ...trade })))
    .onConflictDoNothing({ target: [trades.tenantId, trades.code] })
    .returning({ id: trades.id });
  return added.length;
}

/** Shipped codes the tenant holds under other names, its own trade or one it has renamed. */
export async function tradeConflicts(
  transaction: TenantTransaction,
  tenantId: string,
): Promise<string[]> {
  const held = await transaction
    .select({ code: trades.code, nameEn: trades.nameEn, nameAr: trades.nameAr })
    .from(trades)
    .where(eq(trades.tenantId, tenantId));
  const shipped = new Map<string, (typeof SEED_TRADES)[number]>(
    SEED_TRADES.map((trade) => [trade.code, trade]),
  );
  return held
    .filter((row) => {
      const ours = shipped.get(row.code);
      return ours !== undefined && (ours.nameEn !== row.nameEn || ours.nameAr !== row.nameAr);
    })
    .map((row) => row.code)
    .sort();
}
