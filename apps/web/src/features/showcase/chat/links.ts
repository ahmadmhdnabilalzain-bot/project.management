/** Each record's page shows the conversations on it: only those the viewer's company is in. */
import chat from 'demo-seed:21-provisional-chat.yaml';
import parties from 'demo-seed:02-parties.yaml';
import { z } from 'zod';
import type { RecordLink } from '../define-area';
import type { Viewer } from '../viewer';

const schema = z.object({
  chat: z.object({
    provisional_chat: z.object({
      threads: z.array(
        z.object({
          id: z.string(),
          record: z.string(),
          title: z.string(),
          title_ar: z.string(),
          members: z.array(z.string()),
        }),
      ),
    }),
  }),
  parties: z.object({
    personas: z.array(z.object({ id: z.string(), company: z.string() })),
  }),
});

/** The records that have a page in the showcase. */
const PAGE_OF: Readonly<Record<string, string>> = {
  rfis: 'communication/rfis',
  meetings: 'communication/minutes',
  decisions: 'communication/decisions',
};

export function chatLinks(viewer: Viewer): readonly RecordLink[] {
  const data = schema.parse({ chat, parties });
  const own = new Set(
    data.parties.personas.filter((p) => p.company === viewer.companyId).map((p) => p.id),
  );
  return data.chat.provisional_chat.threads.flatMap((thread) => {
    const [collection = '', id = ''] = thread.record.split(':');
    const pageRef = PAGE_OF[collection];
    if (!pageRef || !thread.members.some((member) => own.has(member))) return [];
    const title = { en: thread.title, ar: thread.title_ar };
    return [
      {
        from: { ref: `${pageRef}/${id}`, title },
        to: { ref: `chat/conversations/${thread.id}`, title },
      },
    ];
  });
}
