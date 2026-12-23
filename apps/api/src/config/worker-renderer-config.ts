/**
 * Where the worker's document jobs find the render instance (ADR-0017 D1). The production profile
 * does not start without it while document control is on; elsewhere the worker starts without,
 * and the jobs stay queued until it is set (docs/design/document-jobs.md §5). The API never
 * renders, so it has none of this.
 */
import { z } from 'zod';
import { ConfigValidationError } from './config-error.js';
import { DEV_DEFAULT_RENDERER_SECRETS } from '../platform/redaction/development-defaults.js';
import { MIN_REDACTABLE_LENGTH } from '../platform/redaction/registered-values.js';

const optionalText = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);

export const workerRendererEnvShape = {
  RENDERER_URL: z.preprocess(
    (value) => (value === '' ? undefined : value),
    z.url({ protocol: /^https?$/ }).optional(),
  ),
  RENDERER_USERNAME: optionalText,
  RENDERER_PASSWORD: optionalText,
};

type WorkerRendererEnv = z.infer<z.ZodObject<typeof workerRendererEnvShape>>;

export interface RendererConnection {
  readonly baseUrl: URL;
  readonly username: string;
  readonly password: string;
}

const NAMES = ['RENDERER_URL', 'RENDERER_USERNAME', 'RENDERER_PASSWORD'] as const;

export function checkWorkerRenderer(
  env: WorkerRendererEnv,
  { strict, production }: { readonly strict: boolean; readonly production: boolean },
  context: z.core.$RefinementCtx,
): void {
  const refuse = (variable: string, message: string): void => {
    context.addIssue({ code: 'custom', path: [variable], message });
  };
  if (NAMES.every((name) => env[name] === undefined)) return;
  NAMES.filter((name) => env[name] === undefined).forEach((name) => {
    refuse(name, 'is required with the other renderer settings');
  });
  const url = env.RENDERER_URL;
  if (url !== undefined && URL.canParse(url)) {
    const { username, password } = new URL(url);
    if (username !== '' || password !== '') {
      refuse('RENDERER_URL', 'must not hold a login; use RENDERER_USERNAME and RENDERER_PASSWORD');
    }
  }
  const secret = env.RENDERER_PASSWORD;
  if (!strict || secret === undefined) return;
  if (DEV_DEFAULT_RENDERER_SECRETS.has(secret)) {
    refuse('RENDERER_PASSWORD', 'must not use a local-development default secret');
  }
  if (production && secret.length < MIN_REDACTABLE_LENGTH) {
    refuse(
      'RENDERER_PASSWORD',
      `must have at least ${String(MIN_REDACTABLE_LENGTH)} characters in the production profile`,
    );
  }
}

export function toWorkerRenderer(env: WorkerRendererEnv): RendererConnection | null {
  const { RENDERER_URL: url, RENDERER_USERNAME: username, RENDERER_PASSWORD: password } = env;
  return url === undefined || username === undefined || password === undefined
    ? null
    : { baseUrl: new URL(url), username, password };
}

/**
 * The production profile needs a renderer while document control is on: without one every review
 * sheet and stamp would wait for ever. Checked once the module switches are known, which come
 * from the environment or from the client folder.
 */
export function assertRendererSet(
  renderer: RendererConnection | null,
  { production, documentsOn }: { readonly production: boolean; readonly documentsOn: boolean },
): RendererConnection | null {
  if (renderer === null && production && documentsOn) {
    throw new ConfigValidationError(
      NAMES.map((variable) => ({
        variable,
        problem: 'is required while document control is on: review sheets and stamps need it',
      })),
    );
  }
  return renderer;
}
