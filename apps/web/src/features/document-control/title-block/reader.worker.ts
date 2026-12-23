/** Reads one file and ends: the page and an upload stay free whatever the file holds. */
import { runReadJob, type ReadJob } from './job';

self.onmessage = ({ data }: MessageEvent<ReadJob>) => {
  // A failure is left to reach the page as the worker's error.
  void runReadJob(data).then((reading) => {
    self.postMessage(reading);
  });
};
