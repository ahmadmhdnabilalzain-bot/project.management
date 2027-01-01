/**
 * The comparable form of a discipline code. People type one discipline as `MEP`, `mep` or ` Mep `,
 * so two codes are the same discipline when their keys are equal. Stored and shown values stay as
 * typed; only a comparison uses the key. In SQL the same rule is `upper(btrim(column))`.
 */
export function disciplineKey(code: string): string {
  return code.trim().toUpperCase();
}
