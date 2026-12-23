import { useMarkup } from './markup/provider';

/**
 * What the review put on a file as it was sent. The stamped file carries none of it, so whoever
 * prints that file has to be told.
 */
export function useReviewMarks(sourceFileId: string | undefined) {
  const markup = useMarkup();
  const file = sourceFileId === undefined ? undefined : markup?.files.get(sourceFileId);
  if (!markup || !file) return { marks: 0, comments: 0, isPending: false };
  const marks = file.layers
    .filter((layer) => layer.state === 'sealed')
    .reduce((sum, layer) => sum + layer.document.annotations.length, 0);
  const comments = markup.comments.filter((comment) => comment.state === 'sealed').length;
  return { marks, comments, isPending: file.isPending };
}
