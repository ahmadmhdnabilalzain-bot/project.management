/** Every area writes its words in both languages (`<area>/locales/{en,ar}.json`). */
import { describe, expect, it } from 'vitest';

const files = import.meta.glob<object>(['./locales/*.json', './*/locales/*.json'], {
  eager: true,
  import: 'default',
});

const keysOf = (value: object, prefix = ''): string[] =>
  Object.entries(value).flatMap(([key, item]: [string, unknown]) =>
    typeof item === 'object' && item !== null
      ? keysOf(item, `${prefix}${key}.`)
      : // Arabic has more plural forms than English.
        [`${prefix}${key.replace(/_(zero|one|two|few|many|other)$/, '')}`],
  );

describe('words of the showcase', () => {
  const english = Object.keys(files).filter((path) => path.endsWith('/en.json'));

  it.each(english)('has_the_same_keys_in_arabic_as_%s', (path) => {
    const arabic = files[path.replace('/en.json', '/ar.json')];

    expect(arabic).toBeDefined();
    expect([...new Set(keysOf(arabic ?? {}))].sort()).toEqual(
      [...new Set(keysOf(files[path] ?? {}))].sort(),
    );
  });
});
