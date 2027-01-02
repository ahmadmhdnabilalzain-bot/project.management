import type { TextStyle } from 'react-native';

/** Inter, and Alexandria for Arabic (L-063). Arabic is never tracked tighter. */
export type TextKind = 'display' | 'title' | 'strong' | 'body' | 'note' | 'label';

export const textStyles: Record<TextKind, TextStyle> = {
  display: { fontSize: 40, lineHeight: 52 },
  title: { fontSize: 24, lineHeight: 34 },
  strong: { fontSize: 16, lineHeight: 24 },
  body: { fontSize: 16, lineHeight: 26 },
  note: { fontSize: 13, lineHeight: 20 },
  label: { fontSize: 13, lineHeight: 20 },
};

const BOLD: ReadonlySet<TextKind> = new Set(['display', 'title', 'strong', 'label']);

export function font(language: 'en' | 'ar', kind: TextKind): TextStyle {
  const family = language === 'ar' ? 'Alexandria' : 'Inter';
  const weight = BOLD.has(kind) ? '500Medium' : '400Regular';
  return {
    fontFamily: `${family}_${weight}`,
    ...(language === 'en' && (kind === 'display' || kind === 'title')
      ? { letterSpacing: -0.5 }
      : {}),
  };
}
