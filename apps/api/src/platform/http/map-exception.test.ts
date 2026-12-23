import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import {
  CONTRACT_PROBLEM_CODES,
  DOCUMENT_CONTROL_PROBLEM_CODES,
  PROBLEM_CODES,
  problemDetailsSchema,
  type ProblemCode,
} from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import {
  WORKFLOW_RULES,
  WorkflowRuleError,
} from '../../modules/platform/workflow/domain/errors.js';
import { DomainError } from '../errors/domain-error.js';
import { NUMBERING_ERROR_REASONS, NumberingError } from '../numbering/numbering.errors.js';
import { RequestValidationError } from '../errors/request-validation.error.js';
import { mapExceptionToProblem } from './map-exception.js';

const context = { requestId: 'req-1', instance: '/projects/42' } as const;

describe('mapExceptionToProblem', () => {
  it.each(
    [PROBLEM_CODES, DOCUMENT_CONTROL_PROBLEM_CODES, CONTRACT_PROBLEM_CODES].flatMap((codes) =>
      Object.values(codes),
    ),
  )('sends %s as a whole problem body, title included', (code) => {
    const error = new DomainError(code, 422, 'A safe message.');

    const { problem } = mapExceptionToProblem(error, context);

    // As the client reads it: an absent title drops out of the JSON.
    expect(problemDetailsSchema.parse(JSON.parse(JSON.stringify(problem)))).toMatchObject({ code });
  });

  it('maps a DomainError to its own code, status and safe message', () => {
    const error = new DomainError(PROBLEM_CODES.notFound, 404, 'Project not found.');

    const { problem, logLevel } = mapExceptionToProblem(error, context);

    expect(problem).toEqual({
      type: 'urn:problem:not-found',
      title: 'Not Found',
      status: 404,
      detail: 'Project not found.',
      instance: '/projects/42',
      code: 'NOT_FOUND',
      requestId: 'req-1',
    });
    expect(logLevel).toBe('warn');
  });

  it('sends the field errors of a 4xx, and none of a 5xx', () => {
    const fieldErrors = [{ path: 'document', message: 'Internal wording.' }];
    const of = (status: number) =>
      mapExceptionToProblem(
        new DomainError(PROBLEM_CODES.internalError, status, 'x', { fieldErrors }),
        context,
      ).problem.errors;

    expect(of(422)).toEqual(fieldErrors);
    expect(of(500)).toBeUndefined();
  });

  it.each([
    [NUMBERING_ERROR_REASONS.scopeMismatch, 'Open it with withScope for that project.'],
    [NUMBERING_ERROR_REASONS.storageInvariant, 'The record number could not be formed.'],
  ])(
    'hides the internal wording of a numbering %s error behind the generic 5xx detail',
    (reason, internalMessage) => {
      const error = new NumberingError(reason, internalMessage);

      const { problem, logLevel } = mapExceptionToProblem(error, context);

      expect(problem.status).toBe(500);
      expect(problem.code).toBe('INTERNAL_ERROR');
      expect(problem.detail).not.toContain(internalMessage);
      expect(problem.detail).toBe(mapExceptionToProblem(new Error('x'), context).problem.detail);
      expect(logLevel).toBe('error');
    },
  );

  it('still returns the safe message of a 4xx DomainError', () => {
    const error = new DomainError(PROBLEM_CODES.notFound, 404, 'Project not found.');

    expect(mapExceptionToProblem(error, context).problem.detail).toBe('Project not found.');
  });

  it('carries the params of a 4xx DomainError and validates against the problem schema', () => {
    const error = new DomainError(PROBLEM_CODES.moneyInText, 422, 'No prices in text.', {
      clientParams: { field: 'title' },
    });

    const { problem } = mapExceptionToProblem(error, context);

    expect(problem.params).toEqual({ field: 'title' });
    expect(problemDetailsSchema.safeParse(problem).success).toBe(true);
  });

  it('omits params when a DomainError has none', () => {
    const error = new DomainError(PROBLEM_CODES.notFound, 404, 'Project not found.');
    expect(mapExceptionToProblem(error, context).problem).not.toHaveProperty('params');
  });

  it('never sends the params of a 5xx DomainError', () => {
    const error = new DomainError(PROBLEM_CODES.internalError, 500, 'Names an internal helper.', {
      clientParams: { table: 'secret_table' },
    });
    const { problem } = mapExceptionToProblem(error, context);
    expect(problem).not.toHaveProperty('params');
    expect(JSON.stringify(problem)).not.toContain('secret_table');
  });

  it('keeps the diagnostic params of a workflow rule error on the server', () => {
    const error = new WorkflowRuleError(WORKFLOW_RULES.factMissing, 'A fact is missing.', {
      ruleKey: 'internal.rule',
    });

    const { problem } = mapExceptionToProblem(error, context);

    expect(problem).not.toHaveProperty('params');
    expect(JSON.stringify(problem)).not.toContain('internal.rule');
  });

  it('maps a RequestValidationError to 400 with per-field errors', () => {
    const error = new RequestValidationError([{ path: 'name', message: 'Required' }]);

    const { problem } = mapExceptionToProblem(error, context);

    expect(problem).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      errors: [{ path: 'name', message: 'Required' }],
    });
  });

  it('maps Nest HttpExceptions by status with fixed wording, not the framework message', () => {
    const notFound = mapExceptionToProblem(new NotFoundException('Cannot GET /x'), context).problem;
    const badRequest = mapExceptionToProblem(
      new BadRequestException('internal: field x'),
      context,
    ).problem;

    expect(notFound).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      detail: 'The requested resource was not found.',
    });
    expect(badRequest).toMatchObject({
      status: 400,
      code: 'BAD_REQUEST',
      detail: 'The request could not be understood.',
    });
    expect(JSON.stringify([notFound, badRequest])).not.toContain('Cannot GET');
    expect(JSON.stringify([notFound, badRequest])).not.toContain('internal: field x');
  });

  it.each([
    [401, 'UNAUTHORIZED', 'Unauthorized'],
    [403, 'FORBIDDEN', 'Forbidden'],
    [413, 'PAYLOAD_TOO_LARGE', 'Payload Too Large'],
    [414, 'URI_TOO_LONG', 'URI Too Long'],
    [415, 'UNSUPPORTED_MEDIA_TYPE', 'Unsupported Media Type'],
  ])('maps a %i HttpException to its own code and title', (status, code, title) => {
    const { problem } = mapExceptionToProblem(new HttpException('framework text', status), context);

    expect(problem).toMatchObject({
      status,
      code,
      title,
      type: expect.stringContaining('urn:problem:') as unknown,
    });
    expect(problem.detail).not.toContain('framework text');
  });

  describe('Fastify client errors', () => {
    const fastifyError = (code: string, statusCode: number, message: string) =>
      Object.assign(new Error(message), { code, statusCode });

    it.each([
      ['FST_ERR_CTP_INVALID_JSON_BODY', 400, 'BAD_REQUEST', 'The request body is not valid JSON.'],
      ['FST_ERR_CTP_EMPTY_JSON_BODY', 400, 'BAD_REQUEST', 'The request body must not be empty.'],
      [
        'FST_ERR_CTP_INVALID_CONTENT_LENGTH',
        400,
        'BAD_REQUEST',
        'The Content-Length header does not match the request body.',
      ],
      ['FST_ERR_CTP_BODY_TOO_LARGE', 413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.'],
      [
        'FST_ERR_CTP_INVALID_MEDIA_TYPE',
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        'The request media type is not supported.',
      ],
      ['FST_ERR_BAD_URL', 400, 'BAD_REQUEST', 'The request URL is malformed.'],
      ['FST_ERR_INVALID_URL', 400, 'BAD_REQUEST', 'The request URL is malformed.'],
      ['FST_ERR_MAX_PARAM_LENGTH', 414, 'URI_TOO_LONG', 'A URL parameter is too long.'],
    ])('maps %s to fixed wording and its own code (%i %s)', (fastifyCode, status, code, detail) => {
      const leaky = fastifyError(fastifyCode, status, 'Unexpected token } in JSON at position 41');

      const { problem, logLevel } = mapExceptionToProblem(leaky, context);

      expect(problem).toMatchObject({ status, detail, code, requestId: 'req-1' });
      expect(JSON.stringify(problem)).not.toContain('position 41');
      expect(logLevel).toBe('warn');
    });

    it('reads the Fastify code from the cause when Nest wraps the error in an HttpException', () => {
      const original = fastifyError('FST_ERR_CTP_INVALID_JSON_BODY', 400, 'raw parser text');
      const wrapped = new HttpException(original.message, 400, { cause: original });

      const { problem } = mapExceptionToProblem(wrapped, context);

      expect(problem.detail).toBe('The request body is not valid JSON.');
      expect(JSON.stringify(problem)).not.toContain('raw parser text');
    });

    it('gives a wrapped unknown FST_ERR code the generic detail for its status', () => {
      const original = fastifyError('FST_ERR_SOMETHING_NEW', 400, 'raw parser text');
      const wrapped = new HttpException(original.message, 400, { cause: original });

      expect(mapExceptionToProblem(wrapped, context).problem.detail).toBe(
        'The request could not be understood.',
      );
    });

    it('gives an unknown FST_ERR code a generic detail for its status, never its message', () => {
      const unknown = fastifyError('FST_ERR_SOMETHING_NEW', 429, 'rate limit bucket abc exceeded');

      const { problem } = mapExceptionToProblem(unknown, context);

      expect(problem).toMatchObject({ status: 429, detail: 'Too many requests. Try again later.' });
      expect(JSON.stringify(problem)).not.toContain('bucket abc');
    });

    it('uses a fallback detail for a 4xx status without specific wording', () => {
      const teapot = fastifyError('FST_ERR_TEAPOT', 418, 'short and stout');

      const { problem } = mapExceptionToProblem(teapot, context);

      expect(problem).toMatchObject({
        status: 418,
        detail: 'The request could not be processed.',
      });
    });

    it('treats a statusCode-bearing error without any code as a generic client error', () => {
      const bare = Object.assign(new Error('raw parser message'), { statusCode: 400 });

      const { problem } = mapExceptionToProblem(bare, context);

      expect(problem.detail).toBe('The request could not be understood.');
    });
  });

  it('hides the message and stack of unexpected errors behind a generic 500', () => {
    const leaky = new Error('relation "projects" does not exist at /srv/app/db.ts:41');

    const { problem, logLevel } = mapExceptionToProblem(leaky, context);
    const serialised = JSON.stringify(problem);

    expect(problem).toMatchObject({ status: 500, code: 'INTERNAL_ERROR', requestId: 'req-1' });
    expect(serialised).not.toContain('relation');
    expect(serialised).not.toContain('/srv/app');
    expect(serialised).not.toContain('stack');
    expect(logLevel).toBe('error');
  });

  it('never returns database error detail or bound parameter values', () => {
    const pgError = Object.assign(new Error('duplicate key value violates unique constraint "k"'), {
      code: '23505',
      detail: 'Key (passport)=(DETAIL-VALUE) already exists.',
      where: 'WHERE-VALUE',
      hint: 'HINT-VALUE',
    });
    const queryError = Object.assign(
      new Error('Failed query: insert into workers values ($1)\nparams: PARAM-VALUE', {
        cause: pgError,
      }),
      { params: ['PARAM-VALUE'] },
    );

    const { problem } = mapExceptionToProblem(queryError, context);

    const body = JSON.stringify(problem);
    for (const leaked of ['DETAIL-VALUE', 'WHERE-VALUE', 'HINT-VALUE', 'PARAM-VALUE', '23505']) {
      expect(body).not.toContain(leaked);
    }
    expect(problem).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
  });

  it('treats non-Error throwables as a generic 500', () => {
    expect(mapExceptionToProblem('boom', context).problem.status).toBe(500);
    expect(mapExceptionToProblem(undefined, context).problem.code).toBe('INTERNAL_ERROR');
  });

  it('always produces a body that satisfies the contract schema', () => {
    for (const thrown of [
      new Error('x'),
      new NotFoundException(),
      new DomainError('BAD_REQUEST', 400, 'm'),
    ]) {
      const { problem } = mapExceptionToProblem(thrown, context);
      expect(problemDetailsSchema.safeParse(problem).success).toBe(true);
    }
  });
});

describe('problem titles', () => {
  const codes = [PROBLEM_CODES, CONTRACT_PROBLEM_CODES].flatMap((set) => Object.values(set));

  it.each(codes)('gives %s a title', (code) => {
    const error = new DomainError(code as ProblemCode, 422, 'Refused.');
    const { problem } = mapExceptionToProblem(error, { requestId: 'r', instance: '/x' });
    expect(problem.title).toEqual(expect.stringMatching(/\S/));
  });
});

describe('a statement that ran out of time', () => {
  const cancelled = Object.assign(new Error('canceling statement due to statement timeout'), {
    code: '57014',
  });

  it.each([
    ['cancelled by the server', new Error('Failed query', { cause: cancelled })],
    ['unanswered within the read timeout', new Error('Query read timeout')],
  ])('is a retryable 503 that is logged, when %s', (_case, error) => {
    const { problem, logLevel } = mapExceptionToProblem(error, context);

    expect(problem).toMatchObject({ status: 503, code: PROBLEM_CODES.serviceUnavailable });
    expect(problem.detail).not.toContain('statement');
    expect(logLevel).toBe('error');
  });
});
