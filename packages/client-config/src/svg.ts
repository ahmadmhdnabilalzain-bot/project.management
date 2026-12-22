import { SaxesParser, type SaxesTagNS } from 'saxes';
import { decodeUtf8 } from './files.js';

/**
 * Why an SVG logo is refused. A logo is served from the product's own address, so a browser that
 * opens it directly must find nothing but a drawing: an XML parser reads it (the same way the
 * browser will), and only listed elements, attributes and value functions pass.
 */
const SVG_NS = 'http://www.w3.org/2000/svg';
const XLINK_NS = 'http://www.w3.org/1999/xlink';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';

const words = (list: string): ReadonlySet<string> => new Set(list.split(' '));

/** Drawing elements only: nothing that runs, loads, embeds or animates. */
const ELEMENTS = words(
  'svg g path rect circle ellipse line polyline polygon defs linearGradient radialGradient ' +
    'stop clipPath mask title desc text tspan use symbol',
);
const ATTRIBUTES = words(
  'aria-hidden aria-label aria-labelledby baseProfile class clip-path clip-rule clipPathUnits ' +
    'color cx cy d data-name display dominant-baseline dx dy enable-background fill ' +
    'fill-opacity fill-rule focusable font-family font-size font-style font-weight fx fy ' +
    'gradientTransform gradientUnits height href id letter-spacing mask maskContentUnits ' +
    'maskUnits offset opacity overflow points preserveAspectRatio r role rx ry shape-rendering ' +
    'spreadMethod stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset ' +
    'stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width style ' +
    'text-anchor transform vector-effect version viewBox visibility width x x1 x2 y y1 y2',
);
/** Names people type, which are never read as style, so brackets in them are only brackets. */
const FREE_TEXT = words('aria-label data-name');
/** The only functions a value may call. `url` is checked apart: it may only point inside. */
const FUNCTIONS = words('url rgb rgba hsl hsla calc matrix translate scale rotate skewx skewy');
/** Control characters other than tab, line feed and carriage return. */
const CONTROL = /(?![\t\n\r])\p{Cc}/u;
const LOCAL_URL = /^\s*(["']?)#/;
const NAME_CHAR = /[a-z0-9-]/i;

class Refusal extends Error {}
const refuse = (problem: string): never => {
  throw new Refusal(problem);
};

/** Each `name(` of a value, walked once. */
function checkFunctions(value: string, attribute: string): void {
  for (let open = value.indexOf('('); open !== -1; open = value.indexOf('(', open + 1)) {
    let start = open;
    while (start > 0 && NAME_CHAR.test(value.charAt(start - 1))) start -= 1;
    const name = value.slice(start, open).toLowerCase();
    const inside = name !== 'url' || LOCAL_URL.test(value.slice(open + 1, open + 64));
    if (name !== '' && (!FUNCTIONS.has(name) || !inside)) {
      refuse(`loads something outside the file in "${attribute}"`);
    }
  }
}

function checkValue(attribute: string, value: string): void {
  if (FREE_TEXT.has(attribute)) return;
  if (value.includes('\\')) refuse(`uses an escape in "${attribute}"`);
  const lower = value.toLowerCase();
  if (lower.includes('javascript:') || lower.includes('@import') || lower.includes('data:')) {
    refuse(`loads something outside the file in "${attribute}"`);
  }
  checkFunctions(value, attribute);
}

function checkAttribute({ uri, local, name, value }: SaxesTagNS['attributes'][string]): void {
  if (uri === XMLNS_NS) return;
  const known =
    (uri === '' && ATTRIBUTES.has(local)) ||
    (uri === XLINK_NS && local === 'href') ||
    (uri === XML_NS && (local === 'space' || local === 'lang'));
  if (local.toLowerCase().startsWith('on')) refuse(`has the event handler "${name}"`);
  if (!known) refuse(`has the attribute "${name}"`);
  if (local === 'href') {
    if (!value.startsWith('#')) refuse('links to something outside the file');
    return;
  }
  checkValue(local, value);
}

function checkTag(tag: SaxesTagNS, isRoot: boolean): void {
  if (isRoot && (tag.uri !== SVG_NS || tag.local !== 'svg')) {
    refuse('is not an SVG file (the first element must be <svg> with its xmlns)');
  }
  if (tag.uri !== SVG_NS || !ELEMENTS.has(tag.local)) refuse(`has the element "${tag.name}"`);
  for (const attribute of Object.values(tag.attributes)) checkAttribute(attribute);
}

function parse(text: string): void {
  const parser = new SaxesParser({ xmlns: true });
  let isRoot = true;
  parser.on('xmldecl', ({ encoding }) => {
    if (encoding !== undefined && encoding.toLowerCase() !== 'utf-8') {
      refuse('declares an encoding other than UTF-8');
    }
  });
  parser.on('doctype', () => refuse('has a doctype'));
  parser.on('processinginstruction', () => refuse('has a processing instruction'));
  parser.on('cdata', () => refuse('has a CDATA section'));
  parser.on('opentag', (tag) => {
    checkTag(tag, isRoot);
    isRoot = false;
  });
  parser.on('error', () => refuse('is not well-formed XML'));
  parser.write(text).close();
}

/** Why the file is refused, or undefined when it only draws. */
export function svgProblem(content: Uint8Array): string | undefined {
  const text = decodeUtf8(content);
  if (text === undefined) return 'is not saved as UTF-8';
  if (CONTROL.test(text)) return 'holds control characters';
  try {
    parse(text);
  } catch (error) {
    if (error instanceof Refusal) return error.message;
    throw error;
  }
  return undefined;
}
