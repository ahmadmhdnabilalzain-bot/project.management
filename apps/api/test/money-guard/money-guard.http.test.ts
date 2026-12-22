import { Body, Controller, Inject, Module, Post } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { moneyFreeText, problemDetailsSchema } from '@pm/contracts';
import { LoggerModule } from 'nestjs-pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createFastifyAdapter } from '../../src/bootstrap/configure-http-app.js';
import { ProblemDetailsFilter } from '../../src/platform/http/problem-details.filter.js';
import { ZodValidationPipe } from '../../src/platform/http/zod-validation.pipe.js';
import { MoneyGuard } from '../../src/platform/money-guard/money-guard.service.js';
import { MoneyGuardModule } from '../../src/platform/money-guard/money-guard.module.js';

const probeSchema = z.object({
  title: moneyFreeText(z.string().trim().min(1).max(200)),
  count: z.number().int().min(0),
});

/** A contract-scoped (CON) body: its text may carry amounts, so no field uses the guard. */
const contractRecordSchema = z.object({ costNote: z.string().trim().min(1).max(200) });

/** What a module's controller looks like: contract-refined body, then the guard for non-request text. */
@Controller('probe')
class ProbeController {
  /** Counts how often a "state change" ran: a refused request must leave it at zero. */
  static writes = 0;

  constructor(@Inject(MoneyGuard) private readonly guard: MoneyGuard) {}

  @Post('contract')
  create(@Body(new ZodValidationPipe(probeSchema)) body: z.infer<typeof probeSchema>) {
    ProbeController.writes += 1;
    return { title: body.title };
  }

  @Post('con')
  createContractRecord(
    @Body(new ZodValidationPipe(contractRecordSchema))
    body: z.infer<typeof contractRecordSchema>,
  ) {
    return { costNote: body.costNote };
  }

  @Post('direct')
  direct(@Body() body: { note: string }) {
    this.guard.check('note', body.note);
    ProbeController.writes += 1;
    return { note: body.note };
  }
}

@Module({
  imports: [LoggerModule.forRoot({ pinoHttp: { level: 'silent' } }), MoneyGuardModule],
  controllers: [ProbeController],
  providers: [{ provide: APP_FILTER, useClass: ProblemDetailsFilter }],
})
class ProbeModule {}

let app: NestFastifyApplication;

beforeAll(async () => {
  const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();
  app = moduleRef.createNestApplication<NestFastifyApplication>(
    createFastifyAdapter({ trustProxyHops: 0 }),
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});

afterAll(async () => {
  await app.close();
});

const post = (url: string, payload: unknown) =>
  app.inject({ method: 'POST', url, payload: payload as object });

describe('MONEY_IN_TEXT over HTTP', () => {
  it('answers 422 with code, type and params.field for a contract field, and changes no state', async () => {
    ProbeController.writes = 0;
    const response = await post('/probe/contract', { title: 'Allow AED 450/m2', count: 1 });

    expect(response.statusCode).toBe(422);
    expect(response.headers['content-type']).toContain('application/problem+json');
    const body = problemDetailsSchema.parse(response.json());
    expect(body).toMatchObject({
      code: 'MONEY_IN_TEXT',
      type: 'urn:problem:money-in-text',
      status: 422,
      params: { field: 'title' },
    });
    // The request id is random and may hold "450": only what the guard wrote is compared.
    expect(JSON.stringify({ ...body, requestId: undefined })).not.toContain('450');
    expect(ProbeController.writes).toBe(0);
  });

  it('answers the same 422 for text the guard checks directly', async () => {
    ProbeController.writes = 0;
    const response = await post('/probe/direct', { note: '5000 dirhams' });

    expect(response.statusCode).toBe(422);
    expect(problemDetailsSchema.parse(response.json()).params).toEqual({ field: 'note' });
    expect(response.body).not.toContain('5000');
    expect(ProbeController.writes).toBe(0);
  });

  it('answers 400 VALIDATION_FAILED when the shape is wrong, even if an amount is also present', async () => {
    const response = await post('/probe/contract', { title: 'AED 450', count: 'many' });
    expect(response.statusCode).toBe(400);
    expect(problemDetailsSchema.parse(response.json()).code).toBe('VALIDATION_FAILED');
  });

  it('exempts a contract (CON) field: the same amount is stored there and refused on a visible one', async () => {
    const amount = 'AED 450/m2 agreed';

    const contractRecord = await post('/probe/con', { costNote: amount });
    expect(contractRecord.statusCode).toBe(201);
    expect(contractRecord.json()).toEqual({ costNote: amount });

    const visibleRecord = await post('/probe/contract', { title: amount, count: 1 });
    expect(visibleRecord.statusCode).toBe(422);
  });

  it('accepts clean text, including Arabic and the false-positive cases of the designs', async () => {
    ProbeController.writes = 0;
    for (const title of [
      'Level 10 slab',
      'Abu Dhabi 2030',
      'جميع المبالغ بالدرهم',
      'Drawing 4000-12',
    ]) {
      const response = await post('/probe/contract', { title, count: 1 });
      expect(response.statusCode, title).toBe(201);
    }
    expect(ProbeController.writes).toBe(4);
  });
});
