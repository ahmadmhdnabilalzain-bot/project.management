/** Characters that reorder the text around them, so what is read differs from what is stored. */
export const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/;
export const BIDI_PROBLEM = 'must not hold hidden text-direction controls';
