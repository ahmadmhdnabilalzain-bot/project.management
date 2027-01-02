/** Problem codes of the plant register. Each is `422`. */
export const PLANT_PROBLEM_CODES = {
  /** R-36: the machine may not be put to work without a verified certificate in date. */
  plantCertificateRequired: 'PLANT_CERTIFICATE_REQUIRED',
  /** The certificate names another machine's serial number. */
  plantCertificateSerialMismatch: 'PLANT_CERTIFICATE_SERIAL_MISMATCH',
  /** An examination of another kind of machine, for example a scaffold inspection on a crane. */
  plantCertificateTypeMismatch: 'PLANT_CERTIFICATE_TYPE_MISMATCH',
  /** Files were added or taken off since the confirmer looked at them. */
  plantCertificateFilesChanged: 'PLANT_CERTIFICATE_FILES_CHANGED',
  /** A certificate past its last day cannot be verified. */
  plantCertificateExpired: 'PLANT_CERTIFICATE_EXPIRED',
  /** A certificate that was already verified, rejected or replaced. */
  plantCertificateDecided: 'PLANT_CERTIFICATE_DECIDED',
  /** A certificate cannot be verified before its file is attached and has passed its check. */
  plantCertificateFileRequired: 'PLANT_CERTIFICATE_FILE_REQUIRED',
  /** A live row with this owner and serial number is already on the project. */
  plantSerialDuplicate: 'PLANT_SERIAL_DUPLICATE',
  /** A demobilised machine takes no change. */
  plantDemobilised: 'PLANT_DEMOBILISED',
} as const;

export type PlantProblemCode = (typeof PLANT_PROBLEM_CODES)[keyof typeof PLANT_PROBLEM_CODES];

export const PLANT_PROBLEM_STATUS: Readonly<Record<PlantProblemCode, number>> = Object.fromEntries(
  Object.values(PLANT_PROBLEM_CODES).map((code) => [code, 422]),
) as Record<PlantProblemCode, number>;
