/** The parts other modules connect; until they do, each provider refuses with its own name. */
export const WORKFLOW_MODULE_REGISTRY = Symbol('WORKFLOW_MODULE_REGISTRY');
export const WORKFLOW_ASSIGNEE_RESOLVER = Symbol('WORKFLOW_ASSIGNEE_RESOLVER');
export const WORKFLOW_SIGNATURE_VERIFIER = Symbol('WORKFLOW_SIGNATURE_VERIFIER');
