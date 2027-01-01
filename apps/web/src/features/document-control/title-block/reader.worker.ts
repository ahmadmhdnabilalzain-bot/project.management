/** Reads one file and ends: the page and an upload stay free whatever the file holds. */
import { answerFor, type ReadJob } from './job';

self.onmessage = ({ data, origin }: MessageEvent<ReadJob>) => {
  // Only the page that started the worker can reach it, and its messages carry no origin.
  if (origin !== '' && origin !== self.location.origin) return;
  void answerFor(data).then((answer) => {
    self.postMessage(answer);
  });
};
