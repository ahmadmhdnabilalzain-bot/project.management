import { type PipeTransform } from '@nestjs/common';
import type { ZodType, z } from 'zod';
import { RequestValidationError } from '../errors/request-validation.error.js';

/**
 * Parses (not just validates) a request part against a contract schema.
 * Handlers then receive the typed, trimmed value, never raw input.
 *
 * Usage: `@Body(new ZodValidationPipe(createProjectSchema)) body: CreateProject`.
 */
export class ZodValidationPipe<S extends ZodType> implements PipeTransform<unknown, z.output<S>> {
  constructor(private readonly schema: S) {}

  transform(value: unknown): z.output<S> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw RequestValidationError.fromZod(result.error);
    }
    return result.data;
  }
}
