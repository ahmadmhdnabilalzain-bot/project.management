import type { ArgumentsHost, HttpArgumentsHost } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { PinoLogger } from 'nestjs-pino';
import { describe, expect, it, vi } from 'vitest';
import { createStub } from '../../../test/support/create-stub.js';
import { ServiceBusyError } from '../concurrency/index.js';
import { DomainError } from '../errors/domain-error.js';
import { ProblemDetailsFilter } from './problem-details.filter.js';

function setup() {
  const send = vi.fn();
  const header = vi.fn().mockReturnValue({ send });
  const status = vi.fn().mockReturnValue({ header });
  const replyHeader = vi.fn();
  const logger = { warn: vi.fn(), error: vi.fn() };
  const request = createStub<FastifyRequest>({ id: 'req-9', url: '/boom?secretish=1' });
  const reply = createStub<FastifyReply>({ status, header: replyHeader });
  const http = createStub<HttpArgumentsHost>({
    getRequest: () => request,
    getResponse: () => reply,
  });
  const host = createStub<ArgumentsHost>({ switchToHttp: () => http });
  const filter = new ProblemDetailsFilter(createStub<PinoLogger>(logger));
  return { filter, host, status, header, replyHeader, send, logger };
}

describe('ProblemDetailsFilter', () => {
  it('replies with application/problem+json and the mapped status', () => {
    const { filter, host, status, header, send } = setup();

    filter.catch(new DomainError('NOT_FOUND', 404, 'Project not found.'), host);

    expect(status).toHaveBeenCalledWith(404);
    expect(header).toHaveBeenCalledWith('content-type', 'application/problem+json');
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ code: 'NOT_FOUND', requestId: 'req-9', instance: '/boom' }),
    );
  });

  it('says when to come back after a busy refusal, and only then', () => {
    const { filter, host, status, replyHeader } = setup();

    filter.catch(new DomainError('NOT_FOUND', 404, 'Project not found.'), host);
    expect(replyHeader).not.toHaveBeenCalled();
    filter.catch(new ServiceBusyError(2), host);

    expect(status).toHaveBeenLastCalledWith(503);
    expect(replyHeader).toHaveBeenCalledWith('retry-after', '2');
  });

  it('strips the query string from `instance`', () => {
    const { filter, host, send } = setup();

    filter.catch(new Error('x'), host);

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ instance: '/boom' }));
  });

  it('never leaks the original error or a stack trace for unexpected failures', () => {
    const { filter, host, send } = setup();

    filter.catch(new Error('connection to 10.0.0.5:5432 refused'), host);

    const body = JSON.stringify(send.mock.calls[0]?.[0]);
    expect(body).not.toContain('10.0.0.5');
    expect(body).not.toContain('at ');
    expect(body).not.toContain('stack');
  });

  it('logs unexpected errors at error level with the original error attached', () => {
    const { filter, host, logger } = setup();
    const cause = new Error('db exploded');

    filter.catch(cause, host);

    expect(logger.error).toHaveBeenCalledWith(
      expect.objectContaining({ err: cause, code: 'INTERNAL_ERROR', status: 500 }),
      expect.stringContaining('INTERNAL_ERROR'),
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs client errors at warn level', () => {
    const { filter, host, logger } = setup();

    filter.catch(new DomainError('BAD_REQUEST', 400, 'nope'), host);

    expect(logger.warn).toHaveBeenCalledOnce();
    expect(logger.error).not.toHaveBeenCalled();
  });
});
