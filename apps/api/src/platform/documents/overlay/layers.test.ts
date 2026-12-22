/** Layers must look the same on screen and on paper, and in every viewer. */
import { PDFArray, PDFDict, PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  colourAt,
  type Picture,
  printedByPdfJs,
  RENDERERS,
} from '../../../../test/support/overlay-pixels.js';
import { type Objects, onePage, rawPdf, stream } from '../../../../test/support/overlay-raw.js';
import { type StampHarness, stampHarness } from '../../../../test/support/overlay-stamping.js';

let harness: StampHarness;

beforeAll(async () => {
  harness = await stampHarness('layers');
});

const VIEWS = { ...RENDERERS, 'pdf.js in print': printedByPdfJs } as const;

/** A square for each layer or membership, across the page from the left. */
const square = (property: string, column: number) =>
  `/OC /${property} BDC 0 g ${String(10 + column * 36)} 80 30 30 re f EMC`;

function layered(config: string, extra: Objects = {}): Objects {
  const contents = ['A', 'B', 'C', 'D', 'E'].map(square).join('\n');
  return {
    ...onePage(contents),
    1: `<</Type/Catalog/Pages 2 0 R/OCProperties<</OCGs[5 0 R 6 0 R 7 0 R]${config}>>>>`,
    3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<</Properties<</A 5 0 R/B 6 0 R/C 7 0 R/D 8 0 R/E 9 0 R>>>>/Contents 4 0 R>>',
    // On screen only, on paper only, and off.
    5: '<</Type/OCG/Name(Screen)/Usage<</Print<</PrintState/OFF>>>>>>',
    6: '<</Type/OCG/Name(Paper)/Usage<</View<</ViewState/OFF>>/Print<</PrintState/ON>>>>>>',
    7: '<</Type/OCG/Name(Draft)/Intent/Design>>',
    // Shown unless the off layer is on, and shown only if it is.
    8: '<</Type/OCMD/VE[/And 5 0 R[/Not 7 0 R]]>>',
    9: '<</Type/OCMD/OCGs[5 0 R 7 0 R]/P/AllOn>>',
    ...extra,
  };
}

const CONFIG =
  '/D<</OFF[6 0 R 7 0 R]/AS[<</Event/Print/Category[/Print]/OCGs[5 0 R 6 0 R]>>]/Order[5 0 R]/RBGroups[[5 0 R 6 0 R]]>>/Configs[<</BaseState/OFF>>]';

const shown = (picture: Picture) =>
  [0, 1, 2, 3, 4].map((column) => colourAt(picture, 25 + column * 36, 105) === 'black');

describe('a drawing with layers', () => {
  it('looks as the file opens, on screen and on paper', async () => {
    const { canonical, hiddenLayers, out } = await harness.stamped(rawPdf(layered(CONFIG)));
    for (const [name, render] of Object.entries(VIEWS)) {
      for (const file of [canonical, out]) {
        expect(shown(await render(file, 1)), name).toEqual([true, false, false, true, false]);
      }
    }
    // The two layers of the file, not the stand-in for the combination that is off.
    expect(hiddenLayers).toBe(2);
  });

  it('counts the other way round when all layers start off', async () => {
    const source = rawPdf(layered('/D<</BaseState/OFF/ON[6 0 R]>>'));
    const { canonical } = await harness.compositor.canonicalize(source);
    for (const render of Object.values(VIEWS)) {
      expect(shown(await render(canonical, 1))).toEqual([false, true, false, false, false]);
    }
  });

  it('leaves no layer that a viewer or a rule can switch', async () => {
    const { canonical } = await harness.compositor.canonicalize(rawPdf(layered(CONFIG)));
    const document = await PDFDocument.load(canonical);
    const properties = document.catalog.lookup(PDFName.of('OCProperties'), PDFDict);
    expect(properties.keys().map((key) => key.decodeText())).toEqual(['OCGs', 'D']);
    const config = properties.lookup(PDFName.of('D'), PDFDict);
    expect(config.keys().map((key) => key.decodeText())).toEqual(['ON', 'OFF', 'Locked']);
    const listed = (dict: PDFDict, key: string) =>
      dict.lookup(PDFName.of(key), PDFArray).asArray().map(String).sort();
    // Every layer is locked, and is either on or off.
    expect(listed(config, 'Locked')).toEqual(listed(properties, 'OCGs'));
    expect([...listed(config, 'ON'), ...listed(config, 'OFF')].sort()).toEqual(
      listed(properties, 'OCGs'),
    );
    // Object by object: the bytes of the file are compressed.
    const entries = document.context
      .enumerateIndirectObjects()
      .flatMap(([, object]) => (object instanceof PDFDict ? [object] : []))
      .flatMap((dict) => dict.entries().map(([key, value]) => `${String(key)} ${String(value)}`));
    const droppedKey = /^\/(?:Usage|Intent|AS|Configs) /;
    const membershipType = / \/OCMD$/;
    expect(entries.filter((entry) => droppedKey.test(entry) || membershipType.test(entry))).toEqual(
      [],
    );
  });

  it('says that something is hidden when only a combination of layers is', async () => {
    const source = rawPdf(layered('', { 9: '<</Type/OCMD/OCGs[5 0 R]/P/AllOff>>' }));
    const { hiddenLayers } = await harness.compositor.canonicalize(source);
    expect(hiddenLayers).toBe(1);
  });

  it('refuses a listed layer that says it is something else', async () => {
    const source = rawPdf(layered(CONFIG, { 5: '<</Type/Font/Name(Screen)>>' }));
    await expect(harness.compositor.canonicalize(source)).rejects.toMatchObject({
      code: 'SOURCE_UNSAFE_CONTENT',
    });
  });

  it('refuses a visibility rule it cannot work out', async () => {
    const source = rawPdf(layered(CONFIG, { 8: '<</Type/OCMD/VE[/Maybe 5 0 R]>>' }));
    await expect(harness.compositor.canonicalize(source)).rejects.toMatchObject({
      code: 'SOURCE_UNSAFE_CONTENT',
    });
  });

  it.each([
    ['a form', '/Type/XObject/Subtype/Form/BBox[0 0 9 9]/OC<</Usage<<>>>>'],
    ['a form, naming layers', '/Type/XObject/Subtype/Form/BBox[0 0 9 9]/OC<</OCGs[5 0 R]>>'],
  ])('refuses a layer of %s that does not say what it is', async (_name, entries) => {
    const source = rawPdf({
      ...onePage('/F Do'),
      1: '<</Type/Catalog/Pages 2 0 R/OCProperties<</OCGs[5 0 R]/D<<>>>>>>',
      3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<</XObject<</F 6 0 R>>>>/Contents 4 0 R>>',
      5: '<</Type/OCG/Name(Draft)>>',
      6: stream('0 0 9 9 re f', entries),
    });
    await expect(harness.compositor.canonicalize(source)).rejects.toMatchObject({
      code: 'SOURCE_UNSAFE_CONTENT',
    });
  });

  const untyped = (listed: string): Objects => ({
    ...onePage('/F Do'),
    1: `<</Type/Catalog/Pages 2 0 R/OCProperties<</OCGs[${listed}]/D<</OFF[${listed}]>>>>>>`,
    3: '<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]/Resources<</XObject<</F 6 0 R>>>>/Contents 4 0 R>>',
    5: '<</Name(Draft)>>',
    6: stream('0 g 0 0 200 200 re f', '/Type/XObject/Subtype/Form/BBox[0 0 200 200]/OC 5 0 R'),
  });

  it('gives a listed layer its type, so that every viewer hides it', async () => {
    const { canonical } = await harness.compositor.canonicalize(rawPdf(untyped('5 0 R')));
    for (const render of Object.values(VIEWS)) {
      expect(colourAt(await render(canonical, 1), 100, 100)).toBe('white');
    }
    const document = await PDFDocument.load(canonical);
    const properties = document.catalog.lookup(PDFName.of('OCProperties'), PDFDict);
    const [layer] = properties.lookup(PDFName.of('OCGs'), PDFArray).asArray();
    const type = document.context.lookup(layer, PDFDict).get(PDFName.of('Type'));
    expect(type).toBe(PDFName.of('OCG'));
  });

  it('refuses a layer that is not listed and says nothing of itself', async () => {
    await expect(harness.compositor.canonicalize(rawPdf(untyped('')))).rejects.toMatchObject({
      code: 'SOURCE_UNSAFE_CONTENT',
    });
  });

  it('has something to fix: pdf.js shows the source otherwise on paper than on screen', async () => {
    const source = rawPdf({ ...layered(CONFIG), 4: stream(square('A', 0)) });
    expect(shown(await RENDERERS['pdf.js'](source, 1))[0]).toBe(true);
    expect(shown(await printedByPdfJs(source, 1))[0]).toBe(false);
  });
});
