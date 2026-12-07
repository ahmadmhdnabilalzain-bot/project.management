import { BadRequestException, HttpException, NotFoundException } from '@nestjs/common';
import { PROBLEM_CODES, problemDetailsSchema } from '@pm/contracts';
import { describe, expect, it } from 'vitest';
import { DomainError } from '../errors/domain-error.js';
import { RequestValidationError } from '../errors/request-validation.error.js';
import { mapExceptionToProblem } from './map-exception.js';

const context = { requestId: 'req-1', instance: '/projects/42' } as const;

describe('mapExceptionToProblem', () => {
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

  describe('Fastify client errors', () => {
    const fastifyError = (code: string, statusCode: number, message: string) =>
      Object.assign(new Error(message), { code, statusCode });

    it.each([
      ['FST_ERR_CTP_INVALID_JSON_BODY', 400, 'The request body is not valid JSON.'],
      ['FST_ERR_CTP_EMPTY_JSON_BODY', 400, 'The request body must not be empty.'],
      [
        'FST_ERR_CTP_INVALID_CONTENT_LENGTH',
        400,
        'The Content-Length header does not match the request body.',
      ],
      ['FST_ERR_CTP_BODY_TOO_LARGE', 413, 'The request body is too large.'],
      ['FST_ERR_CTP_INVALID_MEDIA_TYPE', 415, 'The request media type is not supported.'],
      ['FST_ERR_BAD_URL', 400, 'The request URL is malformed.'],
      ['FST_ERR_INVALID_URL', 400, 'The request URL is malformed.'],
      ['FST_ERR_MAX_PARAM_LENGTH', 414, 'A URL parameter is too long.'],
    ])('maps %s to fixed wording (%i)', (code, status, detail) => {
      const leaky = fastifyError(code, status, 'Unexpected token } in JSON at position 41');

      const { problem, logLevel } = mapExceptionToProblem(leaky, context);

      expect(problem).toMatchObject({ status, detail, code: 'BAD_REQUEST', requestId: 'req-1' });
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
