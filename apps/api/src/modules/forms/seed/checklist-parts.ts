/** The pieces every shipped checklist is built from (design forms-builder §2.4). */

/** A text a person reads: the English and the Arabic say the same. */
export type Text = readonly [en: string, ar: string];

export const text = ([en, ar]: Text) => ({ en, ar });

/** One line that passes, fails or does not apply; a failure needs a note, N/A a reason. */
export const item = (key: string, label: Text) => ({
  key,
  type: 'check',
  label: text(label),
  required: true,
  allowNa: true,
  naRequiresReason: true,
  note: 'required_on_fail',
  photos: { max: 5 },
  passValue: 'yes',
  reportable: true,
});

/** The number or tag that says which thing was inspected. */
export const identifier = (key: string, label: Text) => ({
  key,
  type: 'text',
  label: text(label),
  required: true,
  format: 'identifier',
  maxLength: 40,
  reportable: true,
  searchable: true,
});

export const option = (key: string, label: Text) => ({ key, label: text(label) });

interface Checklist {
  readonly key: string;
  /** `inspection` and `safety` forms are read by the other parties once submitted (L-061). */
  readonly kind?: 'checklist' | 'inspection' | 'safety';
  readonly title: Text;
  /** What was inspected, asked with the area and the date. */
  readonly subject?: readonly Readonly<Record<string, unknown>>[];
  readonly items: readonly ReturnType<typeof item>[];
}

export const checklist = ({ key, kind = 'checklist', title, subject = [], items }: Checklist) => ({
  schema: 1,
  key,
  title: text(title),
  kind,
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [
    {
      key: 'details',
      title: text(['Details', 'التفاصيل']),
      fields: [
        {
          key: 'area',
          type: 'location',
          label: text(['Area inspected', 'المنطقة المفحوصة']),
          required: true,
          primaryLocation: true,
        },
        {
          key: 'inspected_on',
          type: 'date',
          label: text(['Date of inspection', 'تاريخ الفحص']),
          required: true,
        },
        ...subject,
      ],
    },
    { key: 'checks', title: text(['Checks', 'بنود الفحص']), fields: items },
    {
      key: 'sign_off',
      title: text(['Sign-off', 'الاعتماد']),
      fields: [
        {
          key: 'inspector_signature',
          type: 'signature',
          label: text(['Inspector', 'المفتش']),
          methods: ['drawn', 'typed'],
          signerPermission: 'form_submission:submit',
          required: true,
        },
      ],
    },
  ],
});
