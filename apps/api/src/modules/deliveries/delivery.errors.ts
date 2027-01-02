import { PROBLEM_CODES } from '@pm/contracts';
import { DomainError, type DomainProblemCode } from '../../platform/errors/domain-error.js';

export const deliveryNotFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The requested resource was not found.');

export const deliveryForbidden = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You are not permitted to perform this action.');

export const deliveryReferenceInvalid = (field: string): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    `The value of "${field}" does not name a record you can use.`,
  );

export const deliveryNotExpected = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.deliveryNotExpected,
    422,
    'Only a delivery that is still expected can be changed, received or cancelled.',
  );

export const deliveryNoteRequired = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.deliveryNoteRequired,
    422,
    'Add a photo or scan of the delivery note before you receive the goods.',
  );

const ruleBroken = (code: DomainProblemCode, detail: string) => (): DomainError =>
  new DomainError(code, 422, detail);

export const lineNotReceived = ruleBroken(
  PROBLEM_CODES.lineNotReceived,
  'Only a received line that is not yet accepted or disposed of can be inspected.',
);
export const lineNotQuarantined = ruleBroken(
  PROBLEM_CODES.lineNotQuarantined,
  'Only quarantined goods are returned or scrapped.',
);
export const lineMaterialSet = ruleBroken(
  PROBLEM_CODES.lineMaterialSet,
  'This line already names its material.',
);
export const inspectionDoesNotCover = ruleBroken(
  PROBLEM_CODES.inspectionDoesNotCover,
  'The inspection must be of the same approved material, unit and quantity, and of one line only.',
);
export const stockInsufficient = ruleBroken(
  PROBLEM_CODES.stockInsufficient,
  'The movement would take more than is in stock.',
);
export const stockUnitMismatch = ruleBroken(
  PROBLEM_CODES.stockUnitMismatch,
  'This material is kept in stock in another unit.',
);

export const deliveryLinesMismatch = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.deliveryLinesMismatch,
    422,
    'Give the received quantity of every line of this delivery, each once.',
  );
