/** Reads one file and ends: the page and an upload stay free whatever the file holds. */
import { answerFor, type ReadJob } from './job';

self.onmessage = ({ data }: MessageEvent<ReadJob>) => {
  void answerFor(data).then((answer) => {
    self.postMessage(answer);
  });
};
