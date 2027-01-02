import { describe, expect, it } from 'vitest';
import { piecesOf } from './pieces.js';

describe('the pieces a page is kept in', () => {
  it('keeps a short text whole', () => {
    expect(piecesOf('one two', 10)).toEqual(['one two']);
  });

  it('cuts between words and loses none', () => {
    expect(piecesOf('alpha beta gamma delta', 11)).toEqual(['alpha beta', 'gamma delta']);
  });

  it('cuts a word longer than a piece, never inside a character', () => {
    const pieces = piecesOf('ab😀cdefg', 3);

    expect(pieces.join('')).toBe('ab😀cdefg');
    expect(pieces.every((piece) => piece.length <= 3 && piece.isWellFormed())).toBe(true);
  });

  it('gives nothing for no text', () => {
    expect(piecesOf('', 10)).toEqual([]);
  });
});
