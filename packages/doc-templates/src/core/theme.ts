/**
 * The host organisation's letterhead: the only things a tenant may change. Parameters, never
 * markup, CSS, scripts or URLs (ADR-0017 D5).
 */
import { z } from 'zod';
import { line } from './fields.js';
import { rasterImage } from './image.js';

export const DEFAULT_ACCENT = '#0b4f6c';

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast of 4.5:1 against white paper, so headings stay readable when printed. */
export const readableOnWhite = (hex: string): boolean => 1.05 / (luminance(hex) + 0.05) >= 4.5;

export const themeSchema = z.strictObject({
  organisation: line(160),
  addressLines: z.array(line(160)).max(3).default([]),
  accent: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, { error: 'Accent is a #rrggbb colour', abort: true })
    .refine(readableOnWhite, 'Accent is too light to read on white paper')
    .default(DEFAULT_ACCENT),
  logo: rasterImage.optional(),
});

export type DocumentTheme = z.input<typeof themeSchema>;
export type ResolvedTheme = z.output<typeof themeSchema>;
