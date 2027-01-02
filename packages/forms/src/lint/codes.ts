/**
 * Stable codes of the publish-time lint (design forms-builder.md §2.6). Each code names one
 * rule, the same condition always yields the same code, and each has a test that triggers it
 * (`lint.test.ts` fails if a code has no case). The API reports them under the one problem
 * code `FORM_DEFINITION_INVALID`.
 */
export const LINT_CODES = {
  // Rule 1: the document parses against the DSL schema, within the limits.
  schemaInvalid: 'FORM_SCHEMA_INVALID',
  schemaVersionUnsupported: 'FORM_SCHEMA_VERSION_UNSUPPORTED',
  limitExceeded: 'FORM_LIMIT_EXCEEDED',
  unknownProperty: 'FORM_UNKNOWN_PROPERTY',
  // Rule 2: keys.
  keyDuplicate: 'FORM_KEY_DUPLICATE',
  keyReserved: 'FORM_KEY_RESERVED',
  optionKeyDuplicate: 'FORM_OPTION_KEY_DUPLICATE',
  lineageTypeChanged: 'FORM_LINEAGE_TYPE_CHANGED',
  lineageOptionRemoved: 'FORM_LINEAGE_OPTION_REMOVED',
  lineageKeyMismatch: 'FORM_LINEAGE_KEY_MISMATCH',
  // Rule 3 and 11: bilingual text, bidirectional controls.
  textBlank: 'FORM_TEXT_BLANK',
  bidiControl: 'FORM_BIDI_CONTROL',
  textNotNfc: 'FORM_TEXT_NOT_NFC',
  textControlCharacter: 'FORM_TEXT_CONTROL_CHARACTER',
  textMalformed: 'FORM_TEXT_MALFORMED',
  // Rule 4: expressions.
  expressionInvalid: 'FORM_EXPRESSION_INVALID',
  expressionNotBoolean: 'FORM_EXPRESSION_NOT_BOOLEAN',
  computedTypeMismatch: 'FORM_COMPUTED_TYPE_MISMATCH',
  computedCycle: 'FORM_COMPUTED_CYCLE',
  expressionReadsSignature: 'FORM_EXPRESSION_READS_SIGNATURE',
  // Rule 5: bind, audience and facts.
  bindHostUnknown: 'FORM_BIND_HOST_UNKNOWN',
  audiencePartyUnknown: 'FORM_AUDIENCE_PARTY_UNKNOWN',
  factUnknown: 'FORM_FACT_UNKNOWN',
  factType: 'FORM_FACT_TYPE',
  factMismatch: 'FORM_FACT_MISMATCH',
  factDuplicate: 'FORM_FACT_DUPLICATE',
  // A host that keeps each answer as a row of its own (a work inspection) takes a plain list.
  hostFieldType: 'FORM_HOST_FIELD_TYPE',
  hostCondition: 'FORM_HOST_CONDITION',
  hostCheckSetting: 'FORM_HOST_CHECK_SETTING',
  hostKeyUnbound: 'FORM_HOST_KEY_UNBOUND',
  // Rule 6: names other modules own.
  signerPermissionUnknown: 'FORM_SIGNER_PERMISSION_UNKNOWN',
  workflowTemplateUnknown: 'FORM_WORKFLOW_TEMPLATE_UNKNOWN',
  // Rule 7: accessible signing.
  signatureTypedRequired: 'FORM_SIGNATURE_TYPED_REQUIRED',
  // Rule 8: sensitivity and computed fields.
  sensitivityNotAllowed: 'FORM_SENSITIVITY_NOT_ALLOWED',
  computedDisabled: 'FORM_COMPUTED_DISABLED',
  // Rule 9: location and geotag.
  primaryLocationMultiple: 'FORM_PRIMARY_LOCATION_MULTIPLE',
  geotagRequiresImage: 'FORM_GEOTAG_REQUIRES_IMAGE',
  // Rule 10: commercial scope.
  moneyUnit: 'FORM_MONEY_UNIT',
  moneyNamedField: 'FORM_MONEY_NAMED_FIELD',
  contractScopeUnavailable: 'FORM_CONTRACT_SCOPE_UNAVAILABLE',
  // Field consistency beyond the listed rules.
  requiredConflict: 'FORM_REQUIRED_CONFLICT',
  unitUnknown: 'FORM_UNIT_UNKNOWN',
  boundsInvalid: 'FORM_BOUNDS_INVALID',
  repeatRowLabelUnknown: 'FORM_REPEAT_ROW_LABEL_UNKNOWN',
} as const;

export type LintCode = (typeof LINT_CODES)[keyof typeof LINT_CODES];

/** The problem code the API answers with when a publish is refused (design §2.6). */
export const FORM_DEFINITION_INVALID = 'FORM_DEFINITION_INVALID';
