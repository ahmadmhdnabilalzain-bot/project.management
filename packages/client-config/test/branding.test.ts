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

  it('accepts an XML declaration, comments and references inside the file', () => {
    const source = `<?xml version="1.0"?><!-- made by hand -->${svg(
      '<defs><linearGradient id="g"><stop offset="0"/></linearGradient></defs>' +
        '<rect width="8" height="8" fill="url(#g)"/><use href="#g"/><title>A &amp; B</title>',
    )}`;
    expect(svgProblem(source)).toBeUndefined();
  });

  it('checks every attribute of a tag, however long the earlier ones are', () => {
    const long = `data-${'-'.repeat(100_000)}="${'-'.repeat(100_000)}"`;
    expect(svgProblem(svg(`<rect ${long}  onclick = 'a()'/>`))).toContain('onclick');
  });

  it('reads values in either quote, with "=" or the other quote inside', () => {
    expect(svgProblem(svg(`<rect  data-a = "x='1'" data-b='y="2"'  />`))).toBeUndefined();
    expect(svgProblem(svg(`<rect data-a="x=" href='https://x.invalid'/>`))).toContain('outside');
  });

  it('reads comments as comments, whatever they hold', () => {
    expect(svgProblem(svg('<!-- <script> & <!-- --><path d="M0 0"/>'))).toBeUndefined();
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
    ['an outside xlink', svg('<use xlink:href="other.svg#x"/>')],
    ['an outside fill', svg('<rect fill="url(https://example.invalid/x)"/>')],
    ['an outside style', svg('<rect style="background:url(x.png)"/>')],
    ['a script url', svg('<rect fill="javascript:a()"/>')],
    ['an escaped url', svg('<rect fill="u\\72l(x)"/>')],
    ['a numeric entity', svg('<use href="&#104;ttps://x"/>')],
    ['a doctype', `<!DOCTYPE svg>${svg('')}`],
    ['CDATA', svg('<![CDATA[x]]>')],
    ['a processing instruction', svg('<?xml-stylesheet href="x"?>')],
    ['an unquoted attribute', svg('<rect onclick=a()>')],
    ['a tag split by a comment', svg('<scr<!---->ipt>a()</script>')],
    ['not an SVG', '<html></html>'],
    ['text before the root', `x${svg('')}`],
    ['a closing tag first', '</svg>'],
    ['nothing but a comment', '<!-- x -->'],
    ['a comment that is never closed', `${svg('')}<!--`],
    ['many unclosed comment openers', svg('<!--'.repeat(40_000))],
  ])('refuses %s', (_case, source) => {
    expect(svgProblem(source)).toBeDefined();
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
