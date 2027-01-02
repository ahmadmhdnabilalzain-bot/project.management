import {
  PLANT_PROBLEM_CODES,
  type PlantProblemCode,
  PROBLEM_CODES,
  type ProblemCode,
} from '@pm/contracts';
import { DomainError } from '../../platform/errors/domain-error.js';

const refuse = (code: ProblemCode | PlantProblemCode, status: number, message: string) =>
  new DomainError(code, status, message);
const rule = (code: PlantProblemCode, message: string) => refuse(code, 422, message);

export const plantNotFound = () => refuse(PROBLEM_CODES.notFound, 404, 'Record not found.');
export const plantForbidden = () => refuse(PROBLEM_CODES.forbidden, 403, 'You may not do this.');
export const ownRecording = () =>
  refuse(
    PROBLEM_CODES.segregationOfDuties,
    403,
    'Somebody else confirms a certificate you recorded.',
  );
export const certificateRequired = () =>
  rule(
    PLANT_PROBLEM_CODES.plantCertificateRequired,
    'This machine needs a verified certificate in date before it is put to work.',
  );
export const serialMismatch = () =>
  rule(
    PLANT_PROBLEM_CODES.plantCertificateSerialMismatch,
    'The serial number on the certificate is not the serial number of this machine.',
  );
export const typeMismatch = () =>
  rule(
    PLANT_PROBLEM_CODES.plantCertificateTypeMismatch,
    'This kind of certificate does not certify this kind of machine.',
  );
export const certificateExpired = () =>
  rule(PLANT_PROBLEM_CODES.plantCertificateExpired, 'This certificate has run out.');
export const certificateDecided = () =>
  rule(PLANT_PROBLEM_CODES.plantCertificateDecided, 'This certificate was already decided.');
export const certificateFileRequired = () =>
  rule(
    PLANT_PROBLEM_CODES.plantCertificateFileRequired,
    'Attach the certificate and wait for it to pass its check before confirming it.',
  );
export const certificateFilesChanged = () =>
  rule(
    PLANT_PROBLEM_CODES.plantCertificateFilesChanged,
    'The files of this certificate have changed. Look at them again before confirming.',
  );
export const serialDuplicate = () =>
  rule(
    PLANT_PROBLEM_CODES.plantSerialDuplicate,
    'A machine of this owner with this serial number is already on the project.',
  );
export const demobilised = () =>
  rule(PLANT_PROBLEM_CODES.plantDemobilised, 'This machine has left the site.');
export const invalidCompany = (field: string) =>
  refuse(
    PROBLEM_CODES.validationFailed,
    400,
    `The company named as ${field} cannot hold that place on this project.`,
  );
