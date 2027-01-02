import { createExportRoute, downloadExportRoute, getExportRoute } from '@pm/contracts';
import { useMutation } from '@tanstack/react-query';
import { useApiClient } from '../../api/api-client-context';
import { useLanguage } from '../../i18n/use-language';
import { unexpectedAnswer } from '../../api/answers';
import { saveFile } from '../document-control/file-access';

const POLL_MS = 1_000;
/** As long as the job itself may take, and a little for the queue before it. */
const POLLS = 180;

export class MinutesFileError extends Error {}

/** Asks for the PDF of one issued version, waits until it is made and saves it. */
export function useMinutesFile(projectId: string) {
  const client = useApiClient();
  const locale = useLanguage();
  return useMutation({
    mutationFn: async (minutes: {
      readonly id: string;
      readonly meetingRef: string;
    }): Promise<void> => {
      const asked = await client.call(createExportRoute, {
        params: { projectId },
        body: {
          dataset: 'meeting-minutes',
          format: 'pdf',
          locale,
          filters: { minutesId: minutes.id },
        },
        // Each press is a new file: the minutes may have been approved since the last one.
        idempotencyKey: crypto.randomUUID(),
      });
      if (asked.status !== 202) {
        throw unexpectedAnswer(createExportRoute.operationId, asked.status);
      }
      const params = { projectId, exportId: asked.data.id };
      let { status } = asked.data;
      for (let attempt = 0; status === 'queued' || status === 'running'; attempt += 1) {
        if (attempt >= POLLS) throw new MinutesFileError('The file is taking too long.');
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        const answer = await client.call(getExportRoute, { params });
        if (answer.status !== 200) {
          throw unexpectedAnswer(getExportRoute.operationId, answer.status);
        }
        ({ status } = answer.data);
      }
      if (status !== 'succeeded') throw new MinutesFileError('The file was not made.');
      const link = await client.call(downloadExportRoute, { params });
      if (link.status !== 200) {
        throw unexpectedAnswer(downloadExportRoute.operationId, link.status);
      }
      saveFile({ url: link.data.url, filename: `${minutes.meetingRef}.pdf` });
    },
  });
}
