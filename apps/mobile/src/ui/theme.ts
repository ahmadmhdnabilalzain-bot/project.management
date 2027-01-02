import { useColorScheme } from 'react-native';
import { type Palette, palettes } from './palettes';

export type { Palette };

export const radius = { control: 4, panel: 8, sheet: 16 } as const;
export const space = { xs: 4, s: 8, m: 16, l: 24, xl: 40 } as const;

export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? palettes.dark : palettes.light;
}
