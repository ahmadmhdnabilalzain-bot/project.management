import { DOCUMENT_CONTROL_PROBLEM_CODES, PROBLEM_CODES } from '@pm/contracts';
import { DomainError } from '../../../platform/errors/domain-error.js';

/** 404 for a missing row and for one the caller may not see or act on: the two look the same. */
export const notFound = (): DomainError =>
  new DomainError(PROBLEM_CODES.notFound, 404, 'The record was not found.');

export const referenceInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'Choose one or more other companies that take part in this project.',
  );

export const submittalUnknown = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'Choose a shop drawing submittal of your company, for a shop or as-built drawing.',
  );

export const recipientNotActive = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.referenceInvalid,
    422,
    'Choose one or more other companies that are active on this project.',
  );

export const revisionInUse = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionInUse,
    422,
    'This drawing already has a revision in progress. Publish or withdraw it first.',
  );

export const revisionStateInvalid = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionStateInvalid,
    422,
    'The revision cannot be moved that way from where it is now.',
  );

export const notForConstruction = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionStateInvalid,
    422,
    'Only a design drawing that was not issued for construction yet can be issued for it.',
  );

export const notForTender = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionStateInvalid,
    422,
    'A shop or as-built drawing, or one already issued for construction, is not issued for tender.',
  );

export const approvalRequired = (): DomainError =>
  new DomainError(
    // A module code is a `code` of the problem body like a shared one (ruling R3).
    DOCUMENT_CONTROL_PROBLEM_CODES.resubmissionActionsOpen,
    422,
    'This drawing needs an approved submittal with no open actions before it is published.',
  );

/** The submittal behind the sheet is approved, but it names another drawing. */
export const drawingReferenceMismatch = (named: string, sheet: string): DomainError =>
  new DomainError(
    DOCUMENT_CONTROL_PROBLEM_CODES.drawingReferenceMismatch,
    422,
    `The approved submittal is for drawing "${named}", and this sheet is ${sheet}. Send this sheet in a shop drawing submittal that names ${sheet}.`,
  );

export const designByConsultantOnly = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.forbidden,
    403,
    'Only a consultant of this project registers and publishes design drawings.',
  );

export const locationUnknown = (): DomainError =>
  new DomainError(PROBLEM_CODES.referenceInvalid, 422, 'Choose a location of this project.');

export const revisionFileRequired = (): DomainError =>
  new DomainError(PROBLEM_CODES.revisionFileRequired, 422, 'Attach a file to this revision first.');

export const revisionFileNotReady = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionFileNotReady,
    422,
    'The file of this revision has not passed the security check.',
  );

export const conversionNotConfirmed = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.drawingConversionNotConfirmed,
    422,
    'This drawing was converted to PDF. Compare the PDF with the drawing and confirm it first.',
  );

export const conversionNotReady = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionFileNotReady,
    422,
    'There is no converted PDF of this file to confirm.',
  );

export const notTheOriginator = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.forbidden,
    403,
    'Only the company that uploaded the drawing confirms it.',
  );

export const saveNotPermitted = (): DomainError =>
  new DomainError(PROBLEM_CODES.forbidden, 403, 'You may open this file on screen, not save it.');

export const notIssued = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.revisionStateInvalid,
    422,
    'Only a published or archived revision can be printed.',
  );

export const changedWhilePrinting = (): DomainError =>
  new DomainError(PROBLEM_CODES.conflict, 409, 'The revision changed just now. Print it again.');

export const printNotReady = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.drawingPrintNotReady,
    409,
    'The print copy of this file is being prepared. Try again in a minute.',
  );

export const printUnavailable = (why: string): DomainError =>
  new DomainError(PROBLEM_CODES.drawingPrintUnavailable, 422, why);

export const printBusy = (): DomainError =>
  new DomainError(
    PROBLEM_CODES.drawingPrintBusy,
    503,
    'Other copies are being made. Try again in a moment.',
  );
