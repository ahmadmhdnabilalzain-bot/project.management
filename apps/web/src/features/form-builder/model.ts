/**
 * The template a person builds: the parts of the form language (`@pm/forms`) that have a control on
 * screen. Expressions, calculated lines, rules and repeating parts are never written here, and a
 * document that holds any of them is shown but not edited, so that saving loses nothing.
 */
export const BUILDER_FIELD_TYPES = [
  'check',
  'text',
  'number',
  'date',
  'datetime',
  'choice',
  'attachment',
  'location',
  'signature',
  'info',
] as const;
export type BuilderFieldType = (typeof BUILDER_FIELD_TYPES)[number];

export const BUILDER_KINDS = ['safety', 'inspection', 'checklist'] as const;
export type BuilderKind = (typeof BUILDER_KINDS)[number];

export const NOTE_RULES = ['off', 'optional', 'required_on_fail', 'required_on_na'] as const;
export const MAX_PHOTOS = 10;
export const MAX_FILES = 20;
const SIGNER_PERMISSION = 'form_submission:submit';
const KEY_BYTES = 6;

export interface Words {
  readonly en: string;
  readonly ar: string;
}

export interface BuilderOption {
  readonly key: string;
  readonly label: Words;
}

export interface BuilderField {
  readonly key: string;
  readonly type: BuilderFieldType;
  readonly label: Words;
  readonly required?: boolean;
  readonly multiline?: boolean;
  readonly min?: string;
  readonly max?: string | number;
  readonly notFuture?: boolean;
  readonly options?: readonly BuilderOption[];
  readonly multiple?: boolean;
  readonly allowNa?: boolean;
  readonly naRequiresReason?: boolean;
  readonly note?: (typeof NOTE_RULES)[number];
  readonly photos?: { readonly max: number };
  readonly accept?: 'image' | 'any';
  readonly methods?: readonly ('drawn' | 'typed')[];
  readonly signerPermission?: string;
}

export interface BuilderSection {
  readonly key: string;
  readonly title: Words;
  readonly fields: readonly BuilderField[];
}

export interface EditableDocument {
  readonly schema: 1;
  readonly key: string;
  readonly kind: string;
  readonly title: Words;
  readonly bind: { readonly mode: 'standalone' };
  readonly audience: { readonly parties: readonly string[] };
  readonly sections: readonly BuilderSection[];
}

const NO_WORDS: Words = { en: '', ar: '' };

const token = (): string =>
  [...crypto.getRandomValues(new Uint8Array(KEY_BYTES))]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

const newSection = (): BuilderSection => ({ key: `s_${token()}`, title: NO_WORDS, fields: [] });
const newOption = (): BuilderOption => ({ key: `o_${token()}`, label: NO_WORDS });

const SETTINGS: Record<BuilderFieldType, () => Partial<BuilderField>> = {
  check: () => ({ required: true, allowNa: true, note: 'required_on_fail' }),
  text: () => ({}),
  number: () => ({}),
  date: () => ({}),
  datetime: () => ({}),
  choice: () => ({ options: [newOption()] }),
  attachment: () => ({ accept: 'image', max: 5 }),
  location: () => ({}),
  signature: () => ({
    required: true,
    methods: ['drawn', 'typed'],
    signerPermission: SIGNER_PERMISSION,
  }),
  info: () => ({}),
};

export const newDocument = (kind: BuilderKind, title: Words): EditableDocument => ({
  schema: 1,
  // The server replaces the key of every company but the host's.
  key: `form.f${token()}`,
  kind,
  title,
  bind: { mode: 'standalone' },
  audience: { parties: ['contractor'] },
  sections: [newSection()],
});

export const copyOf = (document: EditableDocument): EditableDocument => ({
  ...document,
  key: `form.f${token()}`,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isWords = (value: unknown): boolean =>
  isRecord(value) && typeof value['en'] === 'string' && typeof value['ar'] === 'string';

const plain = (value: Record<string, unknown>, refused: readonly string[]): boolean =>
  refused.every((name) => value[name] === undefined);

const isField = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value['key'] === 'string' &&
  isWords(value['label']) &&
  BUILDER_FIELD_TYPES.some((type) => type === value['type']) &&
  plain(value, ['visibleWhen', 'requiredWhen']) &&
  (value['type'] !== 'choice' || Array.isArray(value['options']));

const isSection = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value['key'] === 'string' &&
  isWords(value['title']) &&
  plain(value, ['visibleWhen', 'rules', 'repeat']) &&
  Array.isArray(value['fields']) &&
  value['fields'].every(isField);

/** The document as the builder edits it, or null when it holds something with no control here. */
export function editableDocument(document: unknown): EditableDocument | null {
  const editable =
    isRecord(document) &&
    isWords(document['title']) &&
    typeof document['key'] === 'string' &&
    typeof document['kind'] === 'string' &&
    isRecord(document['bind']) &&
    document['bind']['mode'] === 'standalone' &&
    isRecord(document['audience']) &&
    Array.isArray(document['sections']) &&
    document['sections'].every(isSection);
  return editable ? (document as unknown as EditableDocument) : null;
}

const moved = <T>(list: readonly T[], from: number, step: -1 | 1): readonly T[] => {
  const to = from + step;
  const held = list[from];
  const other = list[to];
  if (held === undefined || other === undefined) return list;
  return list.map((item, index) => (index === from ? other : index === to ? held : item));
};

const sections = (
  document: EditableDocument,
  change: (all: readonly BuilderSection[]) => readonly BuilderSection[],
): EditableDocument => ({ ...document, sections: change(document.sections) });

const eachSection = (
  document: EditableDocument,
  change: (section: BuilderSection) => BuilderSection,
): EditableDocument => sections(document, (all) => all.map(change));

export const addSection = (document: EditableDocument): EditableDocument =>
  sections(document, (all) => [...all, newSection()]);

export const removeSection = (document: EditableDocument, key: string): EditableDocument =>
  sections(document, (all) => all.filter((section) => section.key !== key));

export const moveSection = (
  document: EditableDocument,
  key: string,
  step: -1 | 1,
): EditableDocument =>
  sections(document, (all) =>
    moved(
      all,
      all.findIndex((section) => section.key === key),
      step,
    ),
  );

export const titleSection = (
  document: EditableDocument,
  key: string,
  title: Words,
): EditableDocument =>
  eachSection(document, (section) => (section.key === key ? { ...section, title } : section));

export const addField = (
  document: EditableDocument,
  sectionKey: string,
  type: BuilderFieldType,
): EditableDocument =>
  eachSection(document, (section) =>
    section.key === sectionKey
      ? {
          ...section,
          fields: [
            ...section.fields,
            { key: `f_${token()}`, type, label: NO_WORDS, ...SETTINGS[type]() },
          ],
        }
      : section,
  );

export const updateField = (
  document: EditableDocument,
  key: string,
  change: Partial<BuilderField>,
): EditableDocument =>
  eachSection(document, (section) => ({
    ...section,
    fields: section.fields.map((field) => (field.key === key ? { ...field, ...change } : field)),
  }));

/** A setting switched back to nothing is taken out: the form language refuses an empty one. */
export const clearSetting = (
  document: EditableDocument,
  key: string,
  name: 'min' | 'max',
): EditableDocument =>
  eachSection(document, (section) => ({
    ...section,
    fields: section.fields.map((field) =>
      field.key === key
        ? (Object.fromEntries(
            Object.entries(field).filter(([held]) => held !== name),
          ) as unknown as BuilderField)
        : field,
    ),
  }));

export const removeField = (document: EditableDocument, key: string): EditableDocument =>
  eachSection(document, (section) => ({
    ...section,
    fields: section.fields.filter((field) => field.key !== key),
  }));

export const moveField = (
  document: EditableDocument,
  key: string,
  step: -1 | 1,
): EditableDocument =>
  eachSection(document, (section) => ({
    ...section,
    fields: moved(
      section.fields,
      section.fields.findIndex((field) => field.key === key),
      step,
    ),
  }));

export const addOption = (document: EditableDocument, fieldKey: string): EditableDocument =>
  eachSection(document, (section) => ({
    ...section,
    fields: section.fields.map((field) =>
      field.key === fieldKey
        ? { ...field, options: [...(field.options ?? []), newOption()] }
        : field,
    ),
  }));

/** The part, and the line in it, that a check of the server points at, counted as on screen. */
export function issuePlace(path: readonly (string | number)[]): {
  readonly part?: number;
  readonly line?: number;
} {
  const [sectionsName, section, fieldsName, field] = path;
  if (sectionsName !== 'sections' || typeof section !== 'number') return {};
  const part = section + 1;
  return fieldsName === 'fields' && typeof field === 'number'
    ? { part, line: field + 1 }
    : { part };
}
