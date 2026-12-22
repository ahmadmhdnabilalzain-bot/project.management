import { describe, expect, it } from 'vitest';
import { LIBRARY_WARNING, problemOf, reportedWarning, warningKind } from './sheet-dropped';

// What the real library says for real files is tested in the browser (e2e/sheet-edge).
describe('problemOf', () => {
  it('takes a warning it does not know for something left out', () => {
    expect(problemOf('Warning: words of a later release')).toBe('omitted');
    expect(problemOf('OpenJPEG: a decoder speaking for itself')).toBe('omitted');
  });

  it('tells a decoder that did not load apart, so that it can be tried again', () => {
    expect(problemOf('Warning: #getJsInstance: TypeError: Failed to fetch')).toBe(
      'decoder-not-loaded',
    );
  });

  it('passes over what takes nothing off a page', () => {
    expect(problemOf('Warning: #getWasmInstance: CompileError: blocked')).toBeUndefined();
    expect(problemOf('Warning: TT: undefined function: 32')).toBeUndefined();
    expect(problemOf('Warning: Unable to read page labels.')).toBeUndefined();
  });
});

describe('warningKind', () => {
  it.each([
    ['Warning: Unable to decode image "img_p0_1": "JpxError: x".', 'Unable to decode image'],
    ['Warning: Unknown command "Secret Tower".', 'Unknown command'],
    ["Warning: Couldn't find Aring in CFF strings", "Couldn't find"],
    ['Warning: Skipping page 7 of the plan', 'Skipping'],
    ['Warning: Node not found for path: a.b', 'Node not found for path'],
  ])('keeps nothing of the file: %s', (warning, kind) => {
    expect(warningKind(warning)).toBe(kind);
  });
});

describe('reportedWarning', () => {
  it('reads our message and no other', () => {
    expect(reportedWarning({ type: LIBRARY_WARNING, warning: 'w' })).toBe('w');
    expect(reportedWarning({ targetName: 'main', data: 'w' })).toBeUndefined();
    expect(reportedWarning(null)).toBeUndefined();
  });
});
