import { BadRequestException, NotFoundException } from '@nestjs/common';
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

  it('maps Nest HttpExceptions by status', () => {
    expect(
      mapExceptionToProblem(new NotFoundException('Cannot GET /x'), context).problem,
    ).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
      detail: 'Cannot GET /x',
    });
    expect(mapExceptionToProblem(new BadRequestException('bad'), context).problem.code).toBe(
      'BAD_REQUEST',
    );
  });

  it('maps Fastify client errors carrying a 4xx statusCode', () => {
    const fastifyError = Object.assign(new Error('Body is not valid JSON'), { statusCode: 400 });

    const { problem, logLevel } = mapExceptionToProblem(fastifyError, context);

    expect(problem).toMatchObject({
      status: 400,
      code: 'BAD_REQUEST',
      detail: 'Body is not valid JSON',
    });
    expect(logLevel).toBe('warn');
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
