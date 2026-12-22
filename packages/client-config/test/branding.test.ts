import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  contrastFailures,
  LOGO_MAX_BYTES,
  loadClientBranding,
  mergeLabels,
  readThemes,
  svgProblem,
  themeCss,
} from '../src/index.js';
import { folder, master, problemsOf } from './fixtures.js';

// The product's real tokens, so that the contrast rules are exercised on real pairs.
const tokensCss = readFileSync(
  join(import.meta.dirname, '../../../apps/web/src/styles/tokens.css'),
  'utf8',
);
const load = (files: Record<string, unknown>) => () =>
  loadClientBranding(folder(files), master(tokensCss));
const problems = (files: Record<string, unknown>) => problemsOf(load(files)).join('\n');

const svg = (inner: string, attributes = ''): string =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"${attributes}>${inner}</svg>`;
const goodLogo = svg('<path d="M0 0h8v8z" fill="#10151c"/>');

describe('an empty folder', () => {
  it('overrides nothing', () => {
    const branding = load({})();
    expect(branding.labels).toEqual({ en: {}, ar: {} });
    expect(branding.theme).toEqual({});
    expect(branding.logo).toBeNull();
    expect(themeCss(branding.theme)).toBe('');
    expect(readThemes(tokensCss, branding.theme)).toEqual(readThemes(tokensCss));
  });
});

describe('labels', () => {
  const both = (en: object, ar: object) => ({
    'labels/en/shop.json': en,
    'labels/ar/shop.json': ar,
  });

  it('lays an override over the built-in text and keeps the rest', () => {
    const branding = load(both({ title: 'Store' }, { title: 'مخزن' }))();
    expect(
      mergeLabels(master(tokensCss).labels.en['shop'] ?? {}, branding.labels.en['shop'] ?? {}),
    ).toMatchObject({ title: 'Store', hello: 'Hello {{name}}' });
  });

  it('takes every plural form of both languages', () => {
    const files = both(
      { files_one: '{{count}} paper', files_other: '{{count}} papers' },
      { files_one: 'ورقة {{count}}', files_two: 'ورقتان {{count}}', files_other: '{{count}} ورقة' },
    );
    expect(problemsOf(load(files))).toEqual([]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    [
      'an English override without its Arabic twin',
      { 'labels/en/shop.json': { title: 'Store' } },
      'labels/ar/shop.json (title): is missing',
    ],
    [
      'an Arabic override without its English twin',
      { 'labels/ar/shop.json': { title: 'مخزن' } },
      'labels/en/shop.json (title): is missing',
    ],
    [
      'a missing plural form',
      both({ files_other: '{{count}} papers' }, { files_other: '{{count}} ورقة' }),
      'labels/ar/shop.json (files_two): is missing',
    ],
    ['a key the product does not have', both({ titel: 'x' }, {}), 'no label with this key'],
    ['a namespace the product does not have', { 'labels/en/shpo.json': { a: 'x' } }, 'labels file'],
    [
      'a lost placeholder',
      both({ hello: 'Hi' }, { hello: 'أهلا {{name}}' }),
      'must use exactly the placeholders of the built-in text: {{name}}',
    ],
    [
      'an unescaped placeholder',
      both({ hello: 'Hi {{- name}}' }, { hello: 'أهلا {{name}}' }),
      'placeholders',
    ],
    ['HTML', both({ title: '<img src=x>' }, { title: 'مخزن' }), 'must be plain text'],
    ['a nested label', both({ title: '$t(common:x)' }, { title: 'مخزن' }), '$t()'],
    ['an empty text', both({ title: ' ' }, { title: 'مخزن' }), 'must not be empty'],
    [
      'a key written with dots',
      both({ 'notFound.title': 'x' }, {}),
      'write it nested instead: {"notFound": {"title": "…"}}',
    ],
    [
      'a hidden direction control',
      both({ title: 'a\u202Eb' }, { title: 'مخزن' }),
      'labels/en/shop.json (title): must not hold hidden text-direction controls',
    ],
    [
      'a __proto__ key',
      { 'labels/en/shop.json': '{"__proto__": {"a": "x"}}' },
      'labels/en/shop.json (__proto__): is not a name',
    ],
    [
      'a file that is not UTF-8',
      { 'labels/en/shop.json': Buffer.from([0x7b, 0xff, 0x7d]) },
      'labels/en/shop.json: is not saved as UTF-8',
    ],
    ['a stray file', { 'labels/en/shop.yaml': 'a: 1' }, 'only <namespace>.json'],
    ['a stray language', { 'labels/fr/shop.json': {} }, 'only the folders "en" and "ar"'],
  ])('refuses %s', (_case, files, expected) => {
    expect(problems(files)).toContain(expected);
  });
});

describe('theme', () => {
  const theme = (colours: object) => ({ 'theme.json': { schemaVersion: 1, ...colours } });

  it('changes the theme it names, and only that one', () => {
    const branding = load(theme({ light: { canvas: '#ffffff' } }))();
    const themed = readThemes(tokensCss, branding.theme);
    expect(themed.light['canvas']).toBe('#ffffff');
    expect(themed.dark).toEqual(readThemes(tokensCss).dark);
    expect(themeCss(branding.theme)).toBe(
      ":root:not([data-theme='dark']) {\n  --color-canvas: #ffffff;\n}\n",
    );
  });

  it('names the pair and the measured ratio when a colour cannot be read', () => {
    expect(problems(theme({ dark: { text: '#0e1217' } }))).toMatch(
      /theme\.json: dark: body text: text on canvas is 1\.00:1, needs 4\.5:1/,
    );
  });

  it('reports a pair whose colour is gone', () => {
    const themes = readThemes(tokensCss);
    const { text: _text, ...rest } = themes.light;
    expect(contrastFailures({ ...themes, light: rest })[0]).toContain('--color-text is missing');
  });

  it('refuses a status colour that changes its meaning', () => {
    expect(problems(theme({ light: { critical: '#14612f' } }))).toContain(
      'light: critical #14612f has hue',
    );
  });

  it('checks the brand ink against the page', () => {
    expect(problems(theme({ light: { ink: '#e0e0e0' } }))).toContain('brand ink');
  });

  it.each([
    [{ light: { acent: '#000000' } }, 'theme.json (light.acent): the theme has no such colour'],
    [{ light: { accent: 'green' } }, 'must be a colour written as #rrggbb'],
    [{ lihgt: {} }, 'lihgt'],
  ])('refuses %j', (colours, expected) => {
    expect(problems(theme(colours))).toContain(expected);
  });
});

describe('logo', () => {
  const pair = (content: string | Buffer, extension = 'svg') => ({
    [`logo/logo-light.${extension}`]: content,
    [`logo/logo-dark.${extension}`]: content,
  });

  it('takes a drawing SVG or a PNG for both looks', () => {
    expect(load(pair(goodLogo))().logo?.['logo-dark']).toEqual({
      file: 'logo/logo-dark.svg',
      extension: 'svg',
    });
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
    expect(problemsOf(load(pair(png, 'png')))).toEqual([]);
  });

  const why = (source: string | Buffer) => svgProblem(Buffer.from(source));

  it('accepts an XML declaration, comments, namespaces and references inside the file', () => {
    const source = `<?xml version="1.0" encoding="UTF-8"?><!-- made by hand -->${svg(
      '<defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs>' +
        '<rect width="8" height="8" fill="url(#g)" style="stroke: rgb(0, 0, 0)"/>' +
        '<use xlink:href="#g"/><title>A &amp; B (1)</title><g data-name="Layer(2)"/>',
      ' xmlns:xlink="http://www.w3.org/1999/xlink" xml:space="preserve"',
    )}`;
    expect(why(source)).toBeUndefined();
    expect(why(`\uFEFF${goodLogo}`)).toBeUndefined();
  });

  it('reads comments as comments, whatever they hold', () => {
    expect(why(svg('<!-- <script> & -> <path/> --><path d="M0 0"/>'))).toBeUndefined();
  });

  it('checks every attribute of a tag, however long the earlier ones are', () => {
    const long = `data-name="${'-('.repeat(50_000)}"`;
    expect(why(svg(`<rect ${long}  onclick = 'a()'/>`))).toContain('onclick');
  });

  it.each<[string, string]>([
    ['a script', svg('<script>alert(1)</script>')],
    ['an event handler', svg('<rect onclick="a()"/>')],
    ['an event handler on the root', svg('', ' onload="a()"')],
    ['foreignObject', svg('<foreignObject></foreignObject>')],
    ['an image', svg('<image href="#a"/>')],
    ['a style sheet', svg('<style>@import url(x)</style>')],
    ['an animation', svg('<animate attributeName="href"/>')],
    ['an outside link', svg('<use href="https://example.invalid/a.svg#x"/>')],
    ['an outside fill', svg('<rect fill="url(https://example.invalid/x)"/>')],
    ['an outside fill in quotes', svg(`<rect fill="url( 'x.svg#a' )"/>`)],
    ['an outside style', svg('<rect style="background:url(x.png)"/>')],
    ['an image set', svg('<rect style="background: image-set(&quot;x.png&quot; 1x)"/>')],
    ['a prefixed image set', svg(`<rect style="background: -webkit-image-set('x' 1x)"/>`)],
    ['a data address', svg('<rect fill="data:x"/>')],
    ['a script address', svg('<rect fill="javascript:a()"/>')],
    ['a script address spelt with references', svg('<rect fill="&#106;avascript:a"/>')],
    ['a link spelt with references', svg('<use href="&#104;ttps://x.invalid"/>')],
    ['an escaped url', svg('<rect fill="u\\72l(x)"/>')],
    ['an unknown entity', svg('<title>&nbsp;</title>')],
    [
      'an xlink under another prefix',
      svg('<use x:href="a.svg#x"/>', ' xmlns:x="http://www.w3.org/1999/xlink"'),
    ],
    ['a prefix that was never declared', svg('<use x:href="#a"/>')],
    ['a base address', svg('<g xml:base="https://x.invalid/"/>')],
    ['another attribute', svg('<rect tabindex="0"/>')],
    ['an element of another namespace', svg('<h:p xmlns:h="http://www.w3.org/1999/xhtml"/>')],
    ['a missing xmlns', '<svg viewBox="0 0 1 1"/>'],
    ['a tag never closed', svg('<g>')],
    ['two roots', `${svg('')}${svg('')}`],
    ['another encoding', `<?xml version="1.0" encoding="ISO-2022-JP"?>${svg('')}`],
    ['an escape byte', svg('<title>\u001B$B</title>')],
    ['a doctype', `<!DOCTYPE svg>${svg('')}`],
    ['CDATA', svg('<![CDATA[x]]>')],
    ['a processing instruction', svg('<?xml-stylesheet href="x"?>')],
    ['an unquoted attribute', svg('<rect onclick=a()/>')],
    ['a comment that is never closed', `${svg('')}<!--`],
    ['not an SVG', '<html></html>'],
    ['an empty file', ''],
  ])('refuses %s', (_case, source) => {
    expect(why(source)).toBeDefined();
  });

  it('refuses bytes that are not UTF-8', () => {
    expect(why(Buffer.from([0xff, 0xfe, 0x3c, 0x00]))).toBe('is not saved as UTF-8');
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['one look only', { 'logo/logo-light.svg': goodLogo }, 'needs both logo-light and logo-dark'],
    ['another name', { 'logo/mark.svg': goodLogo }, 'only logo-light and logo-dark'],
    [
      'two files for one look',
      { ...pair(goodLogo), 'logo/logo-light.png': 'x' },
      'two files for logo-light',
    ],
    ['a PNG that is not one', pair('x', 'png'), 'is not a PNG file'],
    ['a huge file', pair(svg(' '.repeat(LOGO_MAX_BYTES))), 'is larger than 200 KB'],
    ['a scripted SVG', pair(svg('<script/>')), 'has the element "script"'],
  ])('refuses %s', (_case, files, expected) => {
    expect(problems(files)).toContain(expected);
  });
});
