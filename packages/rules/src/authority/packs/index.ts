import { assertValidAuthorityPack } from '../validate-pack.js';
import { ABU_DHABI_AUTHORITY_PACK } from './abu-dhabi.js';
import { AJMAN_AUTHORITY_PACK } from './ajman.js';
import { DUBAI_AUTHORITY_PACK } from './dubai.js';
import { FEDERAL_AUTHORITY_PACK } from './federal.js';
import { FUJAIRAH_AUTHORITY_PACK } from './fujairah.js';
import { RAS_AL_KHAIMAH_AUTHORITY_PACK } from './ras-al-khaimah.js';
import { SHARJAH_AUTHORITY_PACK } from './sharjah.js';
import { UMM_AL_QUWAIN_AUTHORITY_PACK } from './umm-al-quwain.js';

export { FEDERAL_AUTHORITY_PACK };

/** Unverified packs for review and testing. The application does not load them yet. */
export const AUTHORITY_CANDIDATE_PACKS = [
  FEDERAL_AUTHORITY_PACK,
  ABU_DHABI_AUTHORITY_PACK,
  DUBAI_AUTHORITY_PACK,
  SHARJAH_AUTHORITY_PACK,
  AJMAN_AUTHORITY_PACK,
  UMM_AL_QUWAIN_AUTHORITY_PACK,
  RAS_AL_KHAIMAH_AUTHORITY_PACK,
  FUJAIRAH_AUTHORITY_PACK,
] as const;

for (const pack of AUTHORITY_CANDIDATE_PACKS) {
  assertValidAuthorityPack(
    pack,
    pack === FEDERAL_AUTHORITY_PACK ? undefined : FEDERAL_AUTHORITY_PACK,
  );
}
