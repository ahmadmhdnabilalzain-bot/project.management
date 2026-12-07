import { Module } from '@nestjs/common';
import { PolicyGuard } from './policy.guard.js';

/** Provides `PolicyGuard`. Import it where `@UseGuards(PolicyGuard)` is used. */
@Module({ providers: [PolicyGuard], exports: [PolicyGuard] })
export class AuthzModule {}
