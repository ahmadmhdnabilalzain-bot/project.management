import type { SeedTradeCode } from './trades.js';

/**
 * The 40 synthetic demo workers as `[company, trade, name]`, from
 * `docs/design/demo-seed/06-provisional-organisation.yaml`. A test fails if the two differ.
 */
/** Demo company reference, trade, name. */
export type DemoWorker = readonly [company: string, trade: SeedTradeCode, name: string];

export const DEMO_WORKERS: readonly DemoWorker[] = [
  ['gc-ironbark', 'mason', 'Otto Ibarra'],
  ['gc-ironbark', 'mason', 'Wilhelm Tanaka'],
  ['gc-ironbark', 'carpenter', 'Darius Fischer'],
  ['gc-ironbark', 'carpenter', 'Katya Rinaldi'],
  ['gc-ironbark', 'steel_fixer', 'Saskia Cortez'],
  ['gc-ironbark', 'steel_fixer', 'Zora Nightingale'],
  ['gc-ironbark', 'general_labourer', 'Gideon Zielinski'],
  ['gc-ironbark', 'general_labourer', 'Noor Kingsley'],
  ['gc-ironbark', 'tower_crane_operator', 'Ulrich Vasquez'],
  ['gc-ironbark', 'rigger', 'Bastian Haddad'],
  ['mep-palmcool', 'electrician', 'Iris Sorensen'],
  ['mep-palmcool', 'electrician', 'Pavel Eklund'],
  ['mep-palmcool', 'pipefitter', 'Yannick Popescu'],
  ['mep-palmcool', 'pipefitter', 'Farah Bellamy'],
  ['mep-palmcool', 'general_labourer', 'Mustafa Maddox'],
  ['mep-palmcool', 'general_labourer', 'Ulla Yardley'],
  ['dom-emberline-fire', 'fire_systems_technician', 'Bruno Jorgensen'],
  ['dom-emberline-fire', 'fire_systems_technician', 'Ingrid Ulloa'],
  ['dom-emberline-fire', 'fire_systems_technician', 'Prisha Gutierrez'],
  ['dom-quillon-hvac', 'hvac_technician', 'Ximena Rahimi'],
  ['dom-quillon-hvac', 'hvac_technician', 'Eamon Demir'],
  ['dom-quillon-hvac', 'hvac_technician', 'Linnea Ortega'],
  ['dom-quillon-hvac', 'duct_fabricator', 'Stellan Abernethy'],
  ['dom-bluewren-plumbing', 'plumber', 'Zeno Lockhart'],
  ['dom-bluewren-plumbing', 'plumber', 'Greta Whitlock'],
  ['dom-bluewren-plumbing', 'plumber', 'Nikolai Iyer'],
  ['dom-amberfield-boards', 'electrician', 'Viktor Trevelyan'],
  ['dom-amberfield-boards', 'electrician', 'Dalia Fontaine'],
  ['dom-amberfield-boards', 'electrician', 'Kemal Qureshi'],
  ['nsc-skyhollow-lifts', 'lift_installer', 'Sunniva Costa'],
  ['nsc-skyhollow-lifts', 'lift_installer', 'Zdenek Nilsson'],
  ['dom-glasswing-facade', 'glazing_installer', 'Galina Brandt'],
  ['dom-glasswing-facade', 'glazing_installer', 'Nasser Kowalski'],
  ['dom-glasswing-facade', 'mewp_operator', 'Vaclav Vanterpool'],
  ['dom-glasswing-facade', 'mewp_operator', 'Cyrus Hargrave'],
  ['dom-tidemark-wp', 'waterproofing_applicator', 'Jasmine Stanhope'],
  ['dom-tidemark-wp', 'waterproofing_applicator', 'Quentin Elmasry'],
  ['dom-tidemark-wp', 'waterproofing_applicator', 'Xavi Petrenko'],
  ['dom-meadowlark-ceilings', 'ceiling_fixer', 'Elodie Bergstrom'],
  ['dom-meadowlark-ceilings', 'ceiling_fixer', 'Lars Marek'],
];
