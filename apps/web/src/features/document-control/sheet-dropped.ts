/**
 * The library leaves a picture out of a page without telling its caller: one over the size limit,
 * or one it cannot decode. It only warns, inside its worker. These are those two warnings, so that
 * the page can say a picture is missing. A test draws such a file with the real library.
 */
const LEFT_OUT = ['Image exceeded maximum allowed size and was removed.', 'Unable to decode image'];

/** Sent by our worker beside the library's own messages, which ignore it. */
export const PICTURE_LEFT_OUT = 'pm:picture-left-out';

export function isPictureLeftOut(warning: unknown): boolean {
  return typeof warning === 'string' && LEFT_OUT.some((text) => warning.includes(text));
}

export function isLeftOutReport(message: unknown): boolean {
  return (
    typeof message === 'object' &&
    message !== null &&
    (message as { type?: unknown }).type === PICTURE_LEFT_OUT
  );
}
