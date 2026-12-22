/**
 * The template lint of ADR-0017 D2, applied to the rendered output of every template: the page
 * is self-contained, scriptless and direction-neutral.
 */
export function lintPage(html: string): string[] {
  const problems: string[] = [];
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1] ?? '');
  const markup = html.replace(/<style>[\s\S]*?<\/style>/g, '');
  const tags = markup.match(/<[a-zA-Z][^>]*>/g) ?? [];

  if (!/^<!doctype html><html lang="(en|ar)" dir="(ltr|rtl)">/.test(html)) {
    problems.push('root element must set lang and dir');
  }
  for (const tag of tags) {
    if (/^<(script|link|iframe|object|embed|base|form|svg|video|audio)\b/i.test(tag)) {
      problems.push(`forbidden element: ${tag}`);
    }
    if (/\son[a-z]+=/i.test(tag)) problems.push(`event handler: ${tag}`);
    for (const [, , value = ''] of tag.matchAll(/\s(src|href|srcset|action|poster)="([^"]*)"/gi)) {
      if (!/^[A-Za-z0-9._-]+$/.test(value)) problems.push(`non-local reference: ${value}`);
    }
    if (/\shttp-equiv=/i.test(tag)) problems.push(`http-equiv: ${tag}`);
  }
  for (const css of styles) {
    if (css.includes('@import')) problems.push('@import in CSS');
    for (const [, target = ''] of css.matchAll(/url\(([^)]*)\)/g)) {
      if (!/^'[A-Za-z0-9._-]+'$/.test(target)) problems.push(`non-local url(): ${target}`);
    }
    for (const match of css.matchAll(
      /(?:^|[;{\s-])(left|right)\s*:|(?:margin|padding|border)-(left|right)|text-align\s*:\s*(left|right)/g,
    )) {
      problems.push(`physical direction in CSS: ${match[0].trim()}`);
    }
  }
  return problems;
}
