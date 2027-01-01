/**
 * One way to build a template: parse the untrusted input and theme, format, render to static
 * HTML. A template never sees unparsed data.
 */
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { z } from 'zod';
import { TemplateInputError, toInputIssues } from './errors.js';
import { BUNDLED_FONTS } from './fonts.js';
import { createFormatters, type Formatters } from './formats.js';
import { inspectImage } from './image.js';
import { type DocumentTheme, type ResolvedTheme, themeSchema } from './theme.js';
import type {
  DocumentDigits,
  DocumentLocale,
  PageLayout,
  RenderBundle,
  TemplateManifest,
} from './types.js';

export interface RenderContext<Data> {
  readonly data: Data;
  readonly theme: ResolvedTheme;
  readonly locale: DocumentLocale;
  readonly format: Formatters;
  readonly digits: DocumentDigits;
  /** File name of the logo among the bundle's assets, when the theme has one. */
  readonly logoName: string | undefined;
}

interface TemplateDefinition<Schema extends z.ZodType> {
  readonly manifest: TemplateManifest;
  readonly schema: Schema;
  title(context: RenderContext<z.output<Schema>>): string;
  layout(context: RenderContext<z.output<Schema>>): PageLayout;
  body(context: RenderContext<z.output<Schema>>): ReactElement;
  /** Pictures that come with the data, keyed by the bare file name the page refers to. */
  images?(data: z.output<Schema>): Readonly<Record<string, Uint8Array | undefined>>;
}

export interface ComposeRequest {
  /** Untrusted until parsed. */
  readonly data: unknown;
  readonly theme: DocumentTheme;
  readonly locale: DocumentLocale;
  readonly digits?: DocumentDigits;
}

export interface DocumentTemplate {
  readonly manifest: TemplateManifest;
  compose(request: ComposeRequest): RenderBundle;
}

/** Every string in a parsed value, keyed by its path. */
function textFieldsOf(value: unknown, path: string, into: Record<string, string>): void {
  if (typeof value === 'string') into[path] = value;
  else if (value instanceof Uint8Array) return;
  else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      textFieldsOf(child, `${path}.${key}`, into);
    }
  }
}

const toDocument = (element: ReactElement): string =>
  `<!doctype html>${renderToStaticMarkup(element)}`;

export function defineTemplate<Schema extends z.ZodType>(
  definition: TemplateDefinition<Schema>,
): DocumentTemplate {
  const { manifest, schema } = definition;
  return {
    manifest,
    compose({ data, theme, locale, digits = 'latn' }) {
      const parsedData = schema.safeParse(data);
      const parsedTheme = themeSchema.safeParse(theme);
      if (!parsedData.success || !parsedTheme.success) {
        throw new TemplateInputError(manifest.id, [
          ...(parsedData.success ? [] : toInputIssues(parsedData.error, 'data')),
          ...(parsedTheme.success ? [] : toInputIssues(parsedTheme.error, 'theme')),
        ]);
      }
      const { logo } = parsedTheme.data;
      const extension = logo && inspectImage(logo)?.extension;
      const logoName = extension && `logo.${extension}`;
      const context: RenderContext<z.output<Schema>> = {
        data: parsedData.data,
        theme: parsedTheme.data,
        locale,
        format: createFormatters(locale, digits),
        digits,
        logoName,
      };
      const textFields: Record<string, string> = {};
      textFieldsOf(parsedData.data, 'data', textFields);
      textFieldsOf(parsedTheme.data, 'theme', textFields);
      return {
        template: { id: manifest.id, version: manifest.version },
        locale,
        ...(manifest.overlay && { overlay: true as const }),
        title: definition.title(context),
        archivalProfile: manifest.archivalProfile,
        indexHtml: toDocument(definition.body(context)),
        bottomMarginMm: manifest.page.bottomMarginMm,
        ...definition.layout(context),
        assets: [
          ...(logo && logoName ? [{ name: logoName, bytes: logo }] : []),
          ...Object.entries(definition.images?.(parsedData.data) ?? {}).flatMap(([name, bytes]) =>
            bytes ? [{ name, bytes }] : [],
          ),
        ],
        fonts: BUNDLED_FONTS,
        textFields,
      };
    },
  };
}
