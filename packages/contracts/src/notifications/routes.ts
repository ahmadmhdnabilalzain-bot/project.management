import { z } from 'zod';
import { PROBLEM_CONTENT_TYPE, problemDetailsSchema } from '../problem.js';
import { defineRoute } from '../route-contract.js';

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;

export const notificationIdSchema = z.uuid();

export const listNotificationsQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(MAX_PAGE_LIMIT).default(DEFAULT_PAGE_LIMIT),
  cursor: z.string().min(1).max(200).optional(),
  /** The language the screen is shown in. Without it, the one stored for the person. */
  language: z.enum(['en', 'ar']).optional(),
});
export type ListNotificationsQuery = z.infer<typeof listNotificationsQuerySchema>;

export const readAllRequestSchema = z.strictObject({
  /** The `seq` of the newest entry the client has shown. */
  upToSeq: z.int().min(1),
  /** The company the screen was showing. Another one by now is answered 409. */
  organisationId: z.uuid(),
});
export type ReadAllRequest = z.infer<typeof readAllRequestSchema>;

export const notificationSchema = z.object({
  id: z.uuid(),
  seq: z.int(),
  typeKey: z.string(),
  class: z.string(),
  urgency: z.string(),
  title: z.string(),
  record: z.object({
    type: z.string(),
    id: z.uuid(),
    typeLabel: z.string(),
    reference: z.string(),
    projectName: z.string(),
    title: z.string(),
    status: z.string(),
    dueDate: z.iso.date().nullable(),
    deepLink: z.string(),
    when: z.string().optional(),
    place: z.string().optional(),
    note: z.string().optional(),
  }),
  reasons: z.array(z.string()),
  createdAt: z.iso.datetime(),
  readAt: z.iso.datetime().nullable(),
});
export type NotificationResponse = z.infer<typeof notificationSchema>;

export const notificationListSchema = z.object({
  data: z.array(notificationSchema),
  page: z.object({ limit: z.int(), nextCursor: z.string().nullable() }),
});
export type NotificationListResponse = z.infer<typeof notificationListSchema>;

export const unreadCountSchema = z.object({ count: z.int().min(0), capped: z.boolean() });
export type UnreadCountResponse = z.infer<typeof unreadCountSchema>;

const BASE = '/v1/me/notifications';
const tags = ['notifications'];
const noContent = { description: 'Done.', schema: z.never() };
const notFound = {
  description: 'No such notification for the caller.',
  schema: problemDetailsSchema,
  contentType: PROBLEM_CONTENT_TYPE,
};

export const listNotificationsRoute = defineRoute({
  operationId: 'listNotifications',
  method: 'get',
  path: BASE,
  summary: 'The caller’s notifications, newest first (keyset pagination)',
  tags,
  responses: { 200: { description: 'A page of notifications.', schema: notificationListSchema } },
});

export const unreadCountRoute = defineRoute({
  operationId: 'countUnreadNotifications',
  method: 'get',
  path: `${BASE}/unread-count`,
  summary: 'How many visible notifications are unread, capped at 99',
  tags,
  responses: { 200: { description: 'The count.', schema: unreadCountSchema } },
});

export const markReadRoute = defineRoute({
  operationId: 'markNotificationRead',
  method: 'post',
  path: `${BASE}/{notificationId}/read`,
  summary: 'Mark one notification as read (idempotent)',
  tags,
  responses: { 204: noContent, 404: notFound },
});

export const markAllReadRoute = defineRoute({
  operationId: 'markAllNotificationsRead',
  method: 'post',
  path: `${BASE}/read-all`,
  summary: 'Mark every notification up to the newest one shown as read (idempotent)',
  tags,
  responses: {
    204: noContent,
    409: {
      description: 'The person now acts for another company than the screen was made for.',
      schema: problemDetailsSchema,
      contentType: PROBLEM_CONTENT_TYPE,
    },
  },
});
