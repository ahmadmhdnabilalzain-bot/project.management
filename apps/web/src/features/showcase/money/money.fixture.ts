/** Every file of the money data at once, which no viewer ever loads: for tests of the rules. */
import developer from './data/developer.yaml';
import gc from './data/gc-ironbark.yaml';
import mep from './data/mep-palmcool.yaml';
import shared from './data/shared.yaml';
import { mergeMoney, type MoneyData } from './data';

export const everything = (today = '2026-12-23'): MoneyData =>
  mergeMoney({ shared, developer, contractors: [gc, mep] }, today);
