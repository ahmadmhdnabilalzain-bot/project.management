/** One job in a worker of its own, which is ended when it has answered, failed or taken too long. */
import type { Answer, ReadJob, Reading } from './job';

export type Reader = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;

export function inWorker(create: () => Reader, job: ReadJob, ms: number): Promise<Reading> {
  const worker = create();
  return new Promise((resolve, reject) => {
    const end = () => {
      clearTimeout(timer);
      worker.terminate();
    };
    const timer = setTimeout(() => {
      end();
      reject(new Error('Reading the file took too long.'));
    }, ms);
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      end();
      if ('failed' in data) reject(new Error('The file could not be read.'));
      else resolve(data);
    };
    worker.onerror = () => {
      end();
      reject(new Error('The file could not be read.'));
    };
    worker.postMessage(job);
  });
}
