import { ACTING_AS_HEADER } from '@pm/contracts';
import type { Installation } from './installation';
import type { Fetch } from './ports';
import { OfflineError, type Session } from './session';

/** The server answered, and said no. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(`${String(status)} ${code}`);
    this.name = 'ApiError';
  }

  /** Worth trying again later, unchanged. */
  get passes(): boolean {
    return this.status === 401 || this.status === 429 || this.status >= 500;
  }
}

interface Parser<T> {
  parse(value: unknown): T;
}

export interface Request {
  readonly method?: 'GET' | 'POST';
  readonly body?: unknown;
  readonly idempotencyKey?: string;
  /** `userId:organisationId` of whoever wrote what is being sent. */
  readonly actingAs?: string;
}

export class Api {
  /** The company the person chose, when they are in more than one. */
  company: string | null = null;

  constructor(
    private readonly deps: {
      readonly installation: Installation;
      readonly session: Session;
      readonly fetch: Fetch;
    },
  ) {}

  async call<T>(path: string, schema: Parser<T> | null, request: Request = {}): Promise<T> {
    const { installation, session, fetch } = this.deps;
    const headers: Record<string, string> = {
      accept: 'application/json',
      authorization: `Bearer ${await session.accessToken()}`,
    };
    if (this.company !== null) headers['x-pm-company'] = this.company;
    if (request.actingAs !== undefined) headers[ACTING_AS_HEADER] = request.actingAs;
    if (request.idempotencyKey !== undefined)
      headers['idempotency-key'] = `"${request.idempotencyKey}"`;
    if (request.body !== undefined) headers['content-type'] = 'application/json';
    let response: Response;
    try {
      response = await fetch(`${installation.origin}/api${path}`, {
        method: request.method ?? 'GET',
        headers,
        redirect: 'error',
        ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
      });
    } catch (cause) {
      throw new OfflineError({ cause });
    }
    if (!response.ok) {
      const problem = (await response.json().catch(() => null)) as { code?: unknown } | null;
      throw new ApiError(
        response.status,
        typeof problem?.code === 'string' ? problem.code : 'UNKNOWN',
      );
    }
    if (schema === null) return undefined as T;
    return schema.parse(await response.json());
  }
}
