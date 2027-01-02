import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../../platform/errors/domain-error.js';
import { RenderSlots } from '../../../../platform/documents/renderer/render-slots.js';

/** Enough for the people of a project sending at once; beyond it a caller is asked to come back. */
const WAITING = 8;

export const checksBusy = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.serviceUnavailable,
    503,
    'Files are being checked for others. Try again shortly.',
  );

/** Each read holds a file of many megabytes and starts a process. */
export const checkSlots = (): RenderSlots => new RenderSlots(1, WAITING, checksBusy);
