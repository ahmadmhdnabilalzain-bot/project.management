/** Against the real renderer: every glyph comes from a bundled font, or there is no document. */
import { transmittalV1 } from '@pm/doc-templates';
import { SAMPLE_THEME_AR, SAMPLE_TRANSMITTAL_AR } from '@pm/doc-templates/fixtures';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { rendererFor, requestFor } from './support/document-samples.js';
import { inspectPdf } from './support/pdf-inspect.js';
import { type RendererFixture, startRenderer } from './support/renderer.js';

let fixture: RendererFixture;

beforeAll(async () => {
  fixture = await startRenderer();
}, 600_000);

afterAll(async () => {
  // Unset when the start failed; that error must stay the one reported.
  await (fixture as RendererFixture | undefined)?.stop();
});

const withSubject = (subject: string) =>
  requestFor(
    transmittalV1.compose({
      data: { ...SAMPLE_TRANSMITTAL_AR, subject },
      theme: SAMPLE_THEME_AR,
      locale: 'ar',
    }),
  );

describe('fonts of the renderer', () => {
  // The image cannot stand in for a bundled face that is missing. A new font directory in a
  // later image fails here.
  it('has_no_font_of_its_own_but_the_symbol_face_chromium_needs', async () => {
    const { exitCode, stdout } = await fixture.container.exec(['fc-list']);
    expect(exitCode).toBe(0);
    expect(stdout.trim().split('\n')).toEqual([expect.stringContaining('OpenSymbol')]);
  });

  it.each([
    ['hindi', 'राजेश कुमार'],
    ['malayalam', 'രാജേഷ്'],
    ['tamil', 'ராஜேஷ்'],
    ['bengali', 'রাজেশ'],
    ['chinese', '中国建筑'],
    ['emoji', '🚧 ✅'],
  ])('refuses_%s_and_names_the_field', async (_script, subject) => {
    await expect(rendererFor(fixture).render(withSubject(subject))).rejects.toMatchObject({
      code: 'DOCGEN_GLYPH_MISSING',
      defects: expect.arrayContaining([
        expect.objectContaining({ kind: 'glyph_missing', field: 'data.subject' }),
      ]) as unknown,
    });
  });

  it.each([
    ['pashto', 'ټولګي ځای څلور ښار ړنګ ډېر'],
    ['kurdish', 'کوردی ڕێگا ڵ ۆ ێ ە ڤ'],
    ['urdu', 'پاکستان ٹ ڈ ڑ ں ھ ہ ے'],
  ])('draws_%s_from_the_bundled_fonts_only', async (_script, subject) => {
    // The adapter refuses a file that lost text or took a font the page did not ask for.
    const { pdf } = await rendererFor(fixture).render(withSubject(subject));
    const fonts = (await inspectPdf(pdf)).flatMap((page) => page.fonts.map((font) => font.name));
    for (const name of fonts) expect(name).toMatch(/IBMPlexSans|Alexandria|NotoSans/);
  });
});
