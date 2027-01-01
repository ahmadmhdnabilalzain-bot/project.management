import {
  chooseOrganisationRoute,
  getProjectRoute,
  listProjectsRoute,
  livenessRoute,
  markReadRoute,
  openApiRoute,
  readinessRoute,
} from '@pm/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createApiClient } from './client';
import { API_CLIENT_ERROR, ApiError } from './errors';
import { isTransient } from './query-client';

const silentLog = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };

function clientWith(fetchFn: typeof fetch, onUnauthorized?: () => void) {
  return createApiClient({
    baseUrl: '/api',
    ...(onUnauthorized ? { onUnauthorized } : {}),
    fetchFn,
    newRequestId: () => 'req-1',
    log: silentLog,
    timeoutMs: 1000,
  });
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });

const problem = (status: number, code: string) => ({
  type: 'about:blank',
  title: 'Refused',
  status,
  code,
  requestId: 'req-9',
});

describe('createApiClient', () => {
  it('returns_the_parsed_body_for_a_declared_success_status', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(200, { status: 'ok' }));

    const result = await clientWith(fetchFn).call(livenessRoute);

    expect(result).toEqual({ status: 200, data: { status: 'ok' } });
  });

  it('takes_a_204_as_the_success_it_is_although_it_has_no_body', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 204 }));

    const result = await clientWith(fetchFn).call(markReadRoute, {
      params: { notificationId: '0190c7a1-0000-7000-8000-000000000001' },
    });

    expect(result).toEqual({ status: 204, data: undefined });
  });

  it('calls_the_contract_path_under_the_base_url_with_the_cookie_and_no_token', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(200, { status: 'ok' }));

    await clientWith(fetchFn).call(livenessRoute);

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('/api/health');
    expect(init?.method).toBe('GET');
    expect(init?.credentials).toBe('same-origin');
    const headers = new Headers(init?.headers);
    expect(headers.has('authorization')).toBe(false);
    expect(headers.has('x-pm-csrf')).toBe(false);
    expect(headers.get('x-request-id')).toBe('req-1');
  });

  it('sends_the_csrf_header_and_a_json_body_on_a_change', async () => {
    const organisationId = '0190c7a1-0000-7000-8000-000000000001';
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(200, { organisationId }));

    await clientWith(fetchFn).call(chooseOrganisationRoute, { body: { organisationId } });

    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('/api/auth/organisation');
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe(JSON.stringify({ organisationId }));
    const headers = new Headers(init?.headers);
    expect(headers.get('x-pm-csrf')).toBe('1');
    expect(headers.get('content-type')).toBe('application/json');
  });

  it('sends_the_version_read_and_the_operation_key_quoted', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(200, { status: 'ok' }));

    const operation = crypto.randomUUID();
    await clientWith(fetchFn).call(livenessRoute, { ifMatch: 7, idempotencyKey: operation });

    const headers = new Headers(fetchFn.mock.calls[0]?.[1]?.headers);
    expect(headers.get('If-Match')).toBe('"7"');
    expect(headers.get('Idempotency-Key')).toBe(`"${operation}"`);
  });

  it.each(['PUT', 'PATCH', 'DELETE'] as const)('sends the CSRF header on %s', async (method) => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(200, { status: 'ok' }));

    await clientWith(fetchFn).call({ ...livenessRoute, method: method.toLowerCase() as 'put' });

    const init = fetchFn.mock.calls[0]?.[1];
    expect(init?.method).toBe(method);
    expect(new Headers(init?.headers).get('x-pm-csrf')).toBe('1');
  });

  it('fills_path_parameters_encoded_and_refuses_to_call_without_them', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(404, problem(404, 'NOT_FOUND')));

    await expect(
      clientWith(fetchFn).call(getProjectRoute, { params: { projectId: 'a/b?' } }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(fetchFn.mock.calls[0]?.[0]).toBe('/api/auth/projects/a%2Fb%3F');

    await expect(clientWith(fetchFn).call(getProjectRoute)).rejects.toMatchObject({
      code: API_CLIENT_ERROR.contractViolation,
    });
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('sends_only_the_query_values_that_are_set_and_encodes_them', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(200, { status: 'ok' }));

    await clientWith(fetchFn).call(livenessRoute, {
      query: { q: 'a&b c', cursor: '', limit: undefined },
    });

    expect(fetchFn.mock.calls[0]?.[0]).toBe(`/api${livenessRoute.path}?q=a%26b+c`);
  });

  it('reports_every_401_to_the_one_place_that_handles_a_lost_session', async () => {
    const onUnauthorized = vi.fn();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json(401, problem(401, 'SESSION_EXPIRED')));

    await expect(
      clientWith(fetchFn, onUnauthorized).call(listProjectsRoute),
    ).rejects.toBeInstanceOf(ApiError);

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('treats_a_declared_503_readiness_body_as_data_not_an_error', async () => {
    const body = { status: 'not_ready', checks: { database: 'down' } };
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(503, body));

    const result = await clientWith(fetchFn).call(readinessRoute);

    expect(result).toEqual({ status: 503, data: body });
  });

  it('rejects_a_body_that_does_not_match_the_contract', async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(200, { status: 'maybe' }));

    const error = await clientWith(fetchFn)
      .call(livenessRoute)
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      code: API_CLIENT_ERROR.contractViolation,
      status: 200,
      operation: 'getHealth',
    });
  });

  it('maps_a_problem_json_response_to_an_error_with_the_server_code_and_request_id', async () => {
    const problem = {
      type: 'urn:problem:internal-error',
      title: 'Internal Server Error',
      status: 500,
      code: 'INTERNAL_ERROR',
      requestId: 'server-req-9',
    };
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json(500, problem, { 'content-type': 'application/problem+json' }));

    const error = await clientWith(fetchFn)
      .call(openApiRoute)
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: 'INTERNAL_ERROR', status: 500, requestId: 'server-req-9' });
  });

  it('reports_an_undeclared_status_with_an_html_body_as_unexpected_status', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 }));

    const error = await clientWith(fetchFn)
      .call(livenessRoute)
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: API_CLIENT_ERROR.unexpectedStatus, status: 502 });
  });

  it('reports_invalid_json_on_a_declared_status', async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('not json', { status: 200 }));

    const error = await clientWith(fetchFn)
      .call(livenessRoute)
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: API_CLIENT_ERROR.invalidBody });
  });

  it('maps_a_network_failure_to_an_error_that_keeps_the_cause', async () => {
    const cause = new TypeError('Failed to fetch');
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(cause);

    const error = await clientWith(fetchFn)
      .call(livenessRoute)
      .catch((e: unknown) => e);

    expect(error).toMatchObject({ code: API_CLIENT_ERROR.network, requestId: 'req-1' });
    expect((error as ApiError).cause).toBe(cause);
  });

  it('logs_a_failed_call_with_operation_code_and_request_id_but_not_what_was_sent', async () => {
    const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const fetchFn = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('Failed to fetch'));
    const client = createApiClient({
      baseUrl: '/api',
      fetchFn,
      newRequestId: () => 'req-7',
      log,
    });

    const organisationId = '0190c7a1-0000-7000-8000-0000000000aa';
    await client.call(chooseOrganisationRoute, { body: { organisationId } }).catch(() => undefined);

    expect(log.warn).toHaveBeenCalledWith(
      'API call failed.',
      expect.objectContaining({
        operation: 'chooseSessionOrganisation',
        requestId: 'req-7',
        code: API_CLIENT_ERROR.network,
      }),
    );
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain(organisationId);
  });

  it.each([
    ['the connection drops', API_CLIENT_ERROR.network, new AbortController()],
    ['the timeout fires', API_CLIENT_ERROR.timeout, AbortSignal.abort()],
  ] as const)(
    'reports_a_body_that_breaks_off_as_a_passing_failure_when_%s',
    async (_name, code, timeout) => {
      const body = new ReadableStream({
        start(controller) {
          controller.error(new TypeError('terminated'));
        },
      });
      const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(new Response(body));
      const client = createApiClient({
        baseUrl: '/api',
        fetchFn,
        log: silentLog,
        timeoutSignal: () => (timeout instanceof AbortController ? timeout.signal : timeout),
      });

      const failure: unknown = await client.call(livenessRoute).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ApiError);
      expect(failure).toMatchObject({ code });
      expect(isTransient(failure)).toBe(true);
    },
  );

  it.each([
    [true, '1'],
    [false, null],
  ] as const)('says_that_a_call_is_in_the_background_only_when_it_is_%s', async (flag, header) => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValue(json(200, { status: 'ok' }));

    await clientWith(fetchFn).call(livenessRoute, { isBackground: flag });

    const [, init] = fetchFn.mock.calls[0] ?? [];
    expect(new Headers(init?.headers).get('x-pm-background')).toBe(header);
  });

  it('times_out_a_call_whose_timeout_signal_fires', async () => {
    const abortAware: typeof fetch = (_input, init) =>
      init?.signal?.aborted
        ? Promise.reject(new DOMException('aborted', 'AbortError'))
        : new Promise(() => undefined);
    const client = createApiClient({
      baseUrl: '/api',
      fetchFn: abortAware,
      timeoutSignal: () => AbortSignal.abort(),
      newRequestId: () => 'req-2',
      log: silentLog,
    });

    const error = await client.call(livenessRoute).catch((e: unknown) => e);

    expect(error).toMatchObject({ code: API_CLIENT_ERROR.timeout });
  });
});

describe('createApiClient when an action needs a step-up', () => {
  const asked = {
    ...problem(401, 'STEP_UP_REQUIRED'),
    params: { acr: 'pm-password', maxAge: 300 },
  };

  it('says so, and does not treat the session as lost', async () => {
    const onUnauthorized = vi.fn();
    const onStepUpRequired = vi.fn();
    const client = createApiClient({
      baseUrl: '/api',
      onUnauthorized,
      onStepUpRequired,
      fetchFn: vi.fn<typeof fetch>().mockResolvedValue(json(401, asked)),
      log: silentLog,
    });

    await expect(client.call(listProjectsRoute)).rejects.toBeInstanceOf(ApiError);

    expect(onStepUpRequired).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'STEP_UP_REQUIRED' }),
      { keepsInput: false },
    );
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});
