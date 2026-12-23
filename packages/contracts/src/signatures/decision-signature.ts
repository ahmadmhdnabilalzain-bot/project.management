import { z } from 'zod';

/** The signature that travels with a step decision (design `digital-signatures-basic.md` 11). */

export const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

const clientText = z.string().regex(/^[0-9A-Za-z._ -]{1,64}$/);

/** The signature that travels with a decision. The server takes the address from the connection. */
export const decisionSignatureSchema = z.strictObject({
  challengeId: z.uuid(),
  localeShown: z.enum(['en', 'ar']),
  mark: z
    .strictObject({ kind: z.enum(['drawn', 'typed', 'none']), sha256: sha256Schema.nullable() })
    .refine((mark) => (mark.kind === 'none') === (mark.sha256 === null), {
      message: 'A drawn or typed mark has a hash, and no mark has none.',
      path: ['sha256'],
    }),
  client: z.strictObject({
    appVersion: z.string().regex(/^[0-9A-Za-z.+-]{1,64}$/),
    platformClass: clientText,
    browserFamily: clientText,
    osFamily: clientText,
    installId: z.string().regex(/^[0-9A-Za-z._-]{1,128}$/),
    deviceTime: z.iso.datetime(),
  }),
});
export type DecisionSignature = z.infer<typeof decisionSignatureSchema>;
