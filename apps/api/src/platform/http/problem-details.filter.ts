import { type ArgumentsHost, Catch, type ExceptionFilter } from '@nestjs/common';
import { PROBLEM_CONTENT_TYPE } from '@pm/contracts';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { InjectPinoLogger, type PinoLogger } from 'nestjs-pino';
import { ServiceBusyError } from '../concurrency/index.js';
import { mapExceptionToProblem } from './map-exception.js';

/**
 * The API's single error boundary (Standards §4): maps every thrown value to
 * `application/problem+json`, logs it with full detail, and never puts a stack
 * trace or internal message into the response.
 */
@Catch()
export class ProblemDetailsFilter implements ExceptionFilter {
  constructor(@InjectPinoLogger(ProblemDetailsFilter.name) private readonly logger: PinoLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const http = host.switchToHttp();
    const request = http.getRequest<FastifyRequest>();
    const reply = http.getResponse<FastifyReply>();

    const { problem, logLevel } = mapExceptionToProblem(exception, {
      requestId: request.id,
      instance: request.url.split('?')[0] ?? request.url,
    });

    this.logger[logLevel](
      { err: exception, code: problem.code, status: problem.status },
      `Request failed: ${problem.code}`,
    );

    if (exception instanceof ServiceBusyError) {
      void reply.header('retry-after', String(exception.retryAfterSeconds));
    }
    void reply.status(problem.status).header('content-type', PROBLEM_CONTENT_TYPE).send(problem);
  }
}
