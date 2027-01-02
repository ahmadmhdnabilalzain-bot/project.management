// Shared building blocks, in alphabetical order.
export * from './health.js';
export * from './openapi-document.js';
export * from './openapi.js';
export * from './problem.js';
export * from './routes.js';
export * from './all-routes.js';
export * from './typed-text.js';

// One line per module folder, in alphabetical order. A module adds `src/<module>/index.ts` and
// one line here (see README.md, "Adding a module's contracts"). `barrel.test.ts` fails when this
// list is unsorted, names a folder twice, or misses a folder that has an `index.ts`.
export * from './assistant/index.js';
export * from './attachments/index.js';
export * from './auth/index.js';
export * from './authority/index.js';
export * from './blockers/index.js';
export * from './boq/index.js';
export * from './certificates/index.js';
export * from './chat/index.js';
export * from './commercial-terms/index.js';
export * from './contract/index.js';
export * from './dashboards/index.js';
export * from './document-control/index.js';
export * from './typed-line.js';
export * from './documents/index.js';
export * from './events/index.js';
export { FORM_PROBLEM_MESSAGES } from './forms/problem-messages.js';
export * from './forms/submissions.js';
export * from './handover/index.js';
export * from './modules/index.js';
export * from './money-guard/index.js';
export * from './notifications/index.js';
export * from './org-chart/index.js';
export * from './payment-claims/index.js';
export * from './progress/index.js';
export * from './project-stage/index.js';
export * from './project-structure/index.js';
export * from './quality/index.js';
export * from './responsibility/index.js';
export * from './search/index.js';
export * from './signatures/index.js';
export * from './site/index.js';
export * from './staff-documents/index.js';
export * from './subcontracts/index.js';
export * from './tenancy/index.js';
export * from './tenancy/company-register.js';
export * from './tenancy/project-register.js';
export * from './variations/index.js';
export * from './workflow/index.js';
