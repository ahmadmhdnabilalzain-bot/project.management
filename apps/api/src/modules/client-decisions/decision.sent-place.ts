/**
 * The location node of the version last sent, joined beside the record's own so that a reader of
 * that version is decided on where the node stands today.
 */
import { and, eq, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { locationNodes } from '../../platform/database/schema/index.js';
import { clientDecisions } from './decision.schema.js';

export const sentPlace = alias(locationNodes, 'decision_sent_place');

export const onSentPlace = and(
  eq(sentPlace.projectId, clientDecisions.projectId),
  sql`${sentPlace.id} = (${clientDecisions.sentContent}->'fields'->>'locationNodeId')::uuid`,
);
