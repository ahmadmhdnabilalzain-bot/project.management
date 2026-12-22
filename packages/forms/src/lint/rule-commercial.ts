import { LINT_CODES } from './codes.js';
import { issue, type FieldSite, type LintIssue, type LintRule } from './types.js';

/**
 * Words that make a field look like money (design §2.6 item 10). Whole words, never
 * substrings, so `incremental` is not `cost` but `unit_cost` is. Best effort: it backs the
 * author's `commercialScope` declaration and cannot prove it (design §2.4.7).
 */
const MONEY_WORDS: ReadonlySet<string> = new Set([
  // English
  'price',
  'prices',
  'amount',
  'amounts',
  'cost',
  'costs',
  'rate',
  'rates',
  'ipc',
  'variation',
  'variations',
  'payment',
  'payments',
  'invoice',
  'invoices',
  'budget',
  // Arabic
  'سعر',
  'أسعار',
  'اسعار',
  'مبلغ',
  'مبالغ',
  'تكلفة',
  'تكلفه',
  'كلفة',
  'تكاليف',
  'دفعة',
  'دفعات',
  'فاتورة',
  'فواتير',
  'ميزانية',
]);

/** Arabic attaches the definite article (and a conjunction or preposition) to the word. */
const ARABIC_PREFIXES = ['وال', 'بال', 'كال', 'فال', 'ال'];

const WORD_SPLIT = /[^\p{L}\p{N}]+/u;

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .split(WORD_SPLIT)
    .filter((word) => word !== '')
    .flatMap((word) => {
      const prefix = ARABIC_PREFIXES.find(
        (candidate) => word.startsWith(candidate) && word.length > candidate.length,
      );
      return prefix === undefined ? [word] : [word, word.slice(prefix.length)];
    });
/** On a `none` form: no money-family unit and no field whose key or label looks like money. */
export const commercialRule: LintRule = ({ definition, options, sites }) => {
  if (definition.commercialScope === 'contract') {
    if (options.contractFormsAllowed !== false) return [];
    return [
      issue(
        LINT_CODES.contractScopeUnavailable,
        ['commercialScope'],
        'Contract forms cannot be published yet',
        {},
      ),
    ];
  }
  const issues: LintIssue[] = [];
  for (const site of sites) {
    const { field } = site;
    if (
      field.type === 'number' &&
      field.unit !== undefined &&
      options.catalogue.moneyUnits.has(field.unit)
    ) {
      issues.push(
        issue(
          LINT_CODES.moneyUnit,
          [...site.path, 'unit'],
          `Unit "${field.unit}" is money: a form with no commercial scope carries no amounts`,
          {
            unit: field.unit,
          },
        ),
      );
    }
    const hit = moneyWord(site);
    if (hit !== undefined) {
      issues.push(
        issue(
          LINT_CODES.moneyNamedField,
          [...site.path, 'key'],
          `Field "${field.key}" looks like money ("${hit}"): declare commercialScope "contract" or rename it`,
          {
            key: field.key,
            word: hit,
          },
        ),
      );
    }
  }
  return issues;
};

function moneyWord({ field }: FieldSite): string | undefined {
  if (field.type === 'info') return undefined;
  const candidates = [...field.key.split('_'), ...words(field.label.en), ...words(field.label.ar)];
  return candidates.find((candidate) => MONEY_WORDS.has(candidate));
}
