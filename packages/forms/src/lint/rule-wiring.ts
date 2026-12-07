import { LINT_CODES } from './codes.js';
import { issue, type FieldSite, type LintIssue, type LintRule } from './types.js';

/** Types whose answer is a single flat string, number or boolean, so it can be a workflow fact (design §6.3). */
const FACT_TYPES: ReadonlySet<string> = new Set(['choice', 'check', 'number', 'date']);

/**
 * Design §2.6 items 5 and 6: `bind`, `audience.parties` and `facts` are valid, a fact is never
 * free text, and the permission and template names exist in the catalogues other modules own.
 */
export const wiringRule: LintRule = ({ definition, options, sites }) => {
  const { catalogue } = options;
  const issues: LintIssue[] = [];

  if (definition.bind.mode === 'embedded' && !catalogue.hostTypes.has(definition.bind.host)) {
    issues.push(
      issue(
        LINT_CODES.bindHostUnknown,
        ['bind', 'host'],
        `Host record type "${definition.bind.host}" is not registered`,
        {
          host: definition.bind.host,
        },
      ),
    );
  }
  if (
    definition.bind.mode === 'standalone' &&
    definition.bind.workflowTemplateKey !== undefined &&
    !catalogue.workflowTemplateKeys.has(definition.bind.workflowTemplateKey)
  ) {
    issues.push(
      issue(
        LINT_CODES.workflowTemplateUnknown,
        ['bind', 'workflowTemplateKey'],
        `Workflow template "${definition.bind.workflowTemplateKey}" is not registered`,
        { key: definition.bind.workflowTemplateKey },
      ),
    );
  }
  definition.audience.parties.forEach((party, index) => {
    if (!catalogue.partyTypes.has(party)) {
      issues.push(
        issue(
          LINT_CODES.audiencePartyUnknown,
          ['audience', 'parties', index],
          `Unknown party type "${party}"`,
          { party },
        ),
      );
    }
  });
  for (const site of sites) {
    if (site.field.type !== 'signature') continue;
    const { signerPermission, signerParty } = site.field;
    if (!catalogue.permissions.has(signerPermission)) {
      issues.push(
        issue(
          LINT_CODES.signerPermissionUnknown,
          [...site.path, 'signerPermission'],
          `Permission "${signerPermission}" is not in the catalogue`,
          {
            permission: signerPermission,
          },
        ),
      );
    }
    if (signerParty !== undefined && !catalogue.partyTypes.has(signerParty)) {
      issues.push(
        issue(
          LINT_CODES.audiencePartyUnknown,
          [...site.path, 'signerParty'],
          `Unknown party type "${signerParty}"`,
          { party: signerParty },
        ),
      );
    }
  }
  return [...issues, ...factIssues(definition.facts ?? [], sites)];
};

function factIssues(facts: readonly string[], sites: readonly FieldSite[]): LintIssue[] {
  const issues: LintIssue[] = [];
  const byKey = new Map(sites.map((site) => [site.field.key, site]));
  const listed = new Set<string>();

  facts.forEach((key, index) => {
    const path = ['facts', index];
    if (listed.has(key)) {
      issues.push(issue(LINT_CODES.factDuplicate, path, `Fact "${key}" is listed twice`, { key }));
    }
    listed.add(key);
    if (!byKey.has(key)) {
      issues.push(issue(LINT_CODES.factUnknown, path, `Fact "${key}" is not a field`, { key }));
    }
  });

  for (const site of sites) {
    const { field } = site;
    const flagged = 'fact' in field && field.fact === true;
    const isListed = listed.has(field.key);
    if (!flagged && !isListed) continue;
    const reason = factProblem(site);
    if (reason !== undefined) {
      issues.push(
        issue(LINT_CODES.factType, site.path, `Field "${field.key}" cannot be a fact: ${reason}`, {
          key: field.key,
          reason,
        }),
      );
    }
    if (flagged !== isListed) {
      issues.push(
        issue(
          LINT_CODES.factMismatch,
          [...site.path, 'fact'],
          `Field "${field.key}" and the facts list disagree: set "fact" and list the key, or neither`,
          { key: field.key },
        ),
      );
    }
  }
  return issues;
}

function factProblem({ field, section }: FieldSite): string | undefined {
  if (!FACT_TYPES.has(field.type)) return `${field.type} is not a choice, check, number or date`;
  if (field.type === 'choice' && field.multiple === true)
    return 'a multiple choice is a list, not a single value';
  if (section.repeat !== undefined) return 'a field in a repeating section has many values';
  return undefined;
}
