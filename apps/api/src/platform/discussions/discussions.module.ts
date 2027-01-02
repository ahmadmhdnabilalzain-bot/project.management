import { Module } from '@nestjs/common';
import { DiscussableRecords } from './discussable-records.js';

/**
 * The records that have threads. Their owners register here and chat reads it, so that neither
 * depends on the other and chat can be switched off.
 */
@Module({ providers: [DiscussableRecords], exports: [DiscussableRecords] })
export class DiscussionsModule {}
