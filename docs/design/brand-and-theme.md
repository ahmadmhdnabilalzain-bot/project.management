# Brand and theme

The product will be called **MubinFlow - Projects**, and its interface follows the visual system of the owner's MubinFlow repository. This page is the reference for that system as it is built into `apps/web`: what the tokens are, where they live, the rules for using them, and the brand rules for the name and the logo.

- **Source of the look:** the MubinFlow repository, commit `9f098ff`. Only its visual system and brand were taken. None of its features were.
- **Where it lives here:** `apps/web/src/styles/tokens.css` is the single place colours are written. `apps/web/src/brand.ts` is the single place the product name is written.
- **Held by tests:** `src/theme/tokens.test.ts` (contrast, hue and palette rules), `src/theme/no-raw-colour.test.ts` (no colour written outside the tokens file) and `src/brand.test.ts` (no stray copy of the name).

## 1. Principles

1. **Ink and paper.** The page is a tinted paper (`canvas`) with ink text. A card is a slightly lighter surface. Nothing else carries colour by default.
2. **One accent.** Viridian, a deep green with a little blue in it, is the only brand colour. It marks what is active, primary or focused. Everything else is neutral or a status colour.
3. **Status is never colour alone.** Every status colour comes with a word or an icon.
4. **Light and dark are equals.** Each is designed, not derived. The dark theme is not the light one inverted.
5. **Calm motion.** Short, ease-out, no bounce, and none at all when the person asks for reduced motion.
6. **Right-to-left is first class.** English and Arabic share one layout built with logical properties, so Arabic mirrors without separate styles.

Source files in MubinFlow: `apps/web/src/theme/tokens.css` (values and comments), `apps/web/src/theme/base.css` (base rules and reduced motion), `apps/web/src/theme/motion.css`, `docs/design/visual-v2/` (the design record), and `docs/brand/logo/final/README.md` (the logo rules).

## 2. Colour tokens

Every token is a CSS variable named `--color-<name>`, and Tailwind turns each into utilities (`bg-surface`, `text-text-muted`, `border-divider`). Tailwind's default palette is removed, so `bg-slate-100` does not exist. Light values are in the `@theme static` block of `tokens.css`. Dark values are in the `:root[data-theme='dark']` block and replace every one of them.

### Viridian ramp

`viridian-50` to `viridian-900` (`#eef6f3` to `#062b25`, with `600` = `#0b6b57` as the brand step). The themes pick their steps from it. Components use the role tokens below, not the ramp.

### Surfaces and lines

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `canvas` | `#f4f6f8` | `#0e1217` | The page behind everything. The brand paper in light. |
| `surface` | `#ffffff` | `#171c24` | A card, a panel, a table. |
| `surface-2` | `#eef1f4` | `#1f2630` | An inset: a table header, a disabled field, a code block. |
| `raised` | `#ffffff` | `#232b36` | A menu, a popover, a dialog. |
| `border` | `#7c818a` | `#7a818b` | A control's outline. At least 3:1 against `surface` (WCAG 1.4.11). |
| `divider` | `#e6e9ed` | `#232a34` | A hairline between rows and sections. Decorative. |
| `divider-strong` | `#d0d5db` | `#343d49` | A stronger rule, for example under a header. |
| `card-line` | 7% shadow colour | `#272e38` | The hairline round a card. |

### Text

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `text` | `#14181e` | `#eceef1` | Body text. |
| `ink` | `#10151c` | `#f4f6f8` | The brand ink: headings and the wordmark. |
| `text-muted` | `#5b6068` | `#a5abb3` | Secondary text, hints, captions. |
| `text-faint` | `#626770` | `#9299a2` | Tertiary text and placeholders. Still 4.5:1 on its surface. |

### Accent

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `accent` | `#0b6b57` | `#4fbfa3` | The primary button fill, the active indicator, a key chart series. |
| `accent-hover` | `#095446` | `#6dceb4` | Hover on an accent fill. |
| `accent-press` | `#083f36` | `#3fae93` | Pressed. |
| `accent-soft` | `#e6f3ee` | `#12302a` | The selected row, the active nav item, the selected segment. |
| `accent-tint` | `#d6ebe3` | `#173d35` | A stronger accent surface. |
| `accent-line` | `#9fd0bf` | `#2a6b5c` | A border on an accent surface. |
| `accent-text` | `#0b6b57` | `#5cc7ab` | Accent-coloured words and icons. |
| `on-accent` | `#ffffff` | `#06231d` | Text on an accent fill. |
| `focus` | `#0b6b57` | `#4fbfa3` | The focus ring. |

#### Where the accent may appear

- The primary button (one per view where possible).
- The active navigation item and any selected state (a selected segment, a selected row).
- The focus ring.
- A link on hover.
- The key series of a chart.

#### Where it may not appear

- Body text. Use `accent-text` for an accent word, and only for a short label or link.
- Decoration, backgrounds of whole sections, borders of ordinary cards, or a second brand colour. If something is not active, primary, selected or focused, it is neutral.
- Status. Success is `positive`, not the accent, even though both are green. The two greens are different hues and never share a meaning.

### Status

Each status has three tokens: the text and icon colour, a line (border) and a tint (surface). Use them together.

| Meaning | Token | Light text | Dark text |
| --- | --- | --- | --- |
| Positive (approved, done) | `positive`, `positive-line`, `positive-tint` | `#226b2f` | `#7fcf8a` |
| Attention (overdue, warning) | `attention`, `attention-line`, `attention-tint` | `#8a5300` | `#f0bd5e` |
| Critical (rejected, error) | `critical`, `critical-line`, `critical-tint` | `#b42318` | `#ff8a7a` |
| Info (open, in review) | `info`, `info-line`, `info-tint` | `#1f5fa8` | `#7fb2ee` |

**Never colour alone.** A status always carries a word and, in the badge, a small icon that differs by meaning (a tick for positive, a triangle for attention, a cross for critical, an "i" for info). A person who cannot tell the colours apart still gets the meaning. The icon is decorative (`aria-hidden`), because the word already says it.

### Greys and disabled

`grey-100`, `-200`, `-300`, `-500`, `-700` are one cool family for hairlines, placeholders and the comparison series in a chart. `disabled-bg` and `disabled-text` are for disabled controls. Disabled controls are exempt from the contrast rule (WCAG 1.4.3), but `disabled-text` is kept legible anyway.

### Charts

- **Categorical:** `chart-1` to `chart-6`, always in that order. Never cycle, shuffle or add a seventh. Light: `#0b6b57`, `#c07d0a`, `#2f6db5`, `#c9583f`, `#2b3a4f`, `#848e9d`. Dark takes lighter steps (series 5 becomes a near-white so it still reads).
- **Sequential:** `chart-seq-1` to `chart-seq-5`, light to dark for magnitude (the viridian ramp). In dark the order flips so the largest value is still the most prominent.
- **Grid and axis:** `chart-grid` (decorative) and `chart-axis` (a text colour, 4.5:1).
- Every series also needs a label or a pattern. Colour alone does not identify one. The tests keep the six apart for the common forms of colour-blindness and for people with low vision.

### Avatars

Eight tints (`avatar-1` to `avatar-8`), each with its own deep ink (`avatar-ink-1` to `-8`) for the initials. A stable id picks one, so a person keeps the same colour. Never pair a tint with a different ink.

### Shadow and scrim

`shadow` (the colour shadows are mixed from) and `scrim` (the dialog backdrop). Both are the ink in light and black in dark.

## 3. Elevation

Three levels, `shadow-elev-1` to `shadow-elev-3`. In light they are soft layered shadows tinted with the ink. In dark a shadow shows nothing on a dark page, so lifting is done with a lighter surface (`surface`, then `raised`) and a one-pixel hairline. Only `elev-3` (menus, dialogs) adds a deep shadow in dark.

| Level | Use |
| --- | --- |
| `elev-1` | A card at rest. |
| `elev-2` | A card on hover, a popover. |
| `elev-3` | A dialog, a menu, the project switcher panel. |

## 4. Radii, spacing and layout

- **Radius:** `control` 8 px (buttons, fields), `panel` 12 px, `card` 14 px, `card-lg` 16 px, `sheet` 20 px, and the full pill for badges.
- **Spacing:** one 4 px step (`--spacing: 0.25rem`), so `p-4` is 16 px. Use the scale. Do not write pixel values.
- **Page width:** `--container` is 75 rem. Page padding is 16 px on a phone and 32 px from the `md` breakpoint.
- **Touch target:** a control is at least 44 px tall (`md` button size).

## 5. Typography

- **Families:** IBM Plex Sans for Latin and Alexandria for Arabic (the owner's choice, L-063: it was drawn to go with Montserrat, the logo's typeface), self-hosted through exact-pinned `@fontsource` packages (`@fontsource/ibm-plex-sans`, `@fontsource/alexandria`, both 5.3.0). The font stack is `'IBM Plex Sans', 'Alexandria', system-ui, ...`, so the browser picks the right family glyph by glyph in mixed text. Only the Latin and Arabic subsets at weights 400 and 500 are loaded. There is no font CDN. Only fonts whose licence allows commercial use are bundled (L-063). Both are under the SIL Open Font License 1.1, and their licence texts ship with the app in `apps/web/public/licences/`.
- **Scale:** caption 12, secondary 13, body 15, headline 17, title 22, large title 28, display 56 (`text-xs` to `text-3xl`). Weights are 400 and 500 only. Headings are 500, never bold.
- **Numerals:** tabular figures in tables and numeric columns, so columns align. Numbers and dates go through `src/i18n/format.ts` (Latin digits by default).
- **Mixed direction:** wrap an embedded Latin code, a reference number or a time in `<bdi>` or `<time>` so it does not reorder inside Arabic text. The base styles isolate both.
- **The marketing site is different.** MubinFlow's marketing site uses Montserrat. That is the logo's typeface and the marketing voice. The product interface does not use it.

## 6. Focus, motion and reduced motion

- **Focus ring:** every focusable element gets a 2 px ring in `focus` with a 2 px offset, shown for keyboard focus (`:focus-visible`). It is at least 3:1 against both `canvas` and `surface` in both themes. Never remove it.
- **Motion:** 80 ms for a press, 120 ms for a hover or colour change, 200 ms for a panel, 320 ms for a larger change. Ease-out (`cubic-bezier(0.2, 0, 0, 1)`), no bounce, no spring. A hover lift is 1 px and only where motion is allowed.
- **Reduced motion:** with `prefers-reduced-motion: reduce`, every animation and transition is clamped to near zero and the hover lift is dropped. Nothing may depend on motion to be understood.

## 7. Light, dark and the theme choice

- **Three choices:** System (the default), Light and Dark. The account menu and the sign-in screens have a three-button group for it, with `aria-pressed` on the active one.
- **How it is applied:** the `data-theme` attribute on `<html>`. Tailwind's `dark:` variant follows it (`@custom-variant dark`), and `color-scheme` is set so native controls and scrollbars match.
- **Persistence:** the choice is stored under `pm.theme` in `localStorage`. Every read and write is wrapped in try/catch, because storage can be blocked or throw in a private window. If storage fails, the app still works and follows the system setting for that visit.
- **No flash:** `public/theme-boot.js` is a small classic script in `<head>` that sets `data-theme` before the first paint. It is an external file, not inline, because the Caddy content security policy allows `script-src 'self'` only. Its logic is exercised by `src/theme/theme-boot.test.ts`.
- **System changes:** while the choice is System, the app follows the operating system live (a `matchMedia` listener).
- **Browser chrome:** the `theme-color` meta tag is the light canvas in HTML and is updated from the computed `canvas` token once the app starts.
- **Not ported:** MubinFlow also has a Sunlit theme (bright sun, high contrast) and an OLED theme. They are for field apps and are not part of this product yet. Adding one means a third token block and a third column in the contrast test.

## 8. Contrast (WCAG 2.2 AA)

`src/theme/tokens.test.ts` reads `tokens.css` and checks every pair below in both themes. A pair that fails fails the build.

| Pair | Minimum |
| --- | --- |
| `text`, `text-muted`, `text-faint` on `canvas`, `surface`, `surface-2` | 4.5:1 |
| `accent-text` on every surface, `accent-soft` and `accent-tint` | 4.5:1 |
| `on-accent` on `accent`, `accent-hover`, `accent-press` | 4.5:1 |
| Status text on every surface and on its own tint; body and muted text on each tint | 4.5:1 |
| `chart-axis` on `surface` | 4.5:1 |
| Avatar initials on their tint | 4.5:1 |
| `border` and `focus` against `canvas`, `surface`, `surface-2` and `raised`; `accent` fill against `canvas`, `surface`, `surface-2` | 3:1 (non-text, 1.4.11) |
| Chart series 1 to 6 against `surface` and `canvas`; `disabled-text` on `disabled-bg` | 3:1 |

The same test also holds the design rules: the accent's hue stays in the green-blue band, status hues stay in their bands, nothing is purple, greys are neutral, every dark token that must differ does, dark shadows are hairlines, and the default palette is gone.

## 9. Right-to-left

- **Logical properties only.** `ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `text-start`, `text-end`, `rounded-s-*`, `rounded-e-*`. `pnpm lint` fails on `ml-`, `pr-`, `left-`, `text-left` and similar.
- **Mirroring:** the layout, the nav and the dividers mirror for free. A directional icon (an arrow, a chevron) must flip. A symmetric icon, a logo or a number must not.
- **The wordmark does not flip.** The Latin wordmark stays as it is in the Arabic interface (see the logo rules below).
- **Numbers and codes** keep their own direction through `<bdi>` and `<time>`.
- **Type:** Alexandria covers Arabic, its marks and digits, Persian and Urdu, and body line heights are tall enough for its marks.
- **Check:** the end-to-end suite switches to Arabic and runs axe in both directions.

## 10. Logo and name

### Assets

All assets are in `apps/web/public/brand/` and referenced through `BRAND_ASSETS` in `src/brand.ts`. They are copied from `docs/brand/logo/final/` in MubinFlow.

| File | Use |
| --- | --- |
| `mubinflow-wordmark-ink.svg` | The wordmark on a light background. |
| `mubinflow-wordmark-paper.svg` | The wordmark on a dark background. |
| `mubinflow-wordmark-black.svg`, `-white.svg` | Single-colour print and stamps only. |
| `mubinflow-monogram-light.svg`, `-dark.svg` | The rounded tile with the M, where the wordmark does not fit. |
| `favicon.svg`, `favicon-16.png`, `favicon-32.png` | Browser tab icons. |
| `app-icon-180.png`, `app-icon-512.png` | Apple touch icon and home-screen icons. |

### Rules

The wordmark is "Mubin" in Montserrat Bold and "Flow" in Montserrat Light, written **MubinFlow** with a capital M and F, outlined to vector paths.

- **Variant by theme:** ink on light, paper on dark. The header renders both images and shows one, so there is no flash on a theme change. Alt text is "MubinFlow", and the link round it has an accessible name of the full product name.
- **Clear space:** keep a margin round the wordmark equal to the height of the lowercase "n". Nothing sits inside it.
- **Minimum size:** the wordmark is never narrower than 96 px. Below that, use the monogram.
- **Never:** change the weights, the case or the spacing, recolour it outside the variants above, add effects, stretch it, or place it on a busy background.
- **In the Arabic interface:** the Latin wordmark stays as it is. Only the descriptor beside it is translated. There is no Arabic wordmark.
- **The lockup:** `Lockup` (`src/components/ui/wordmark.tsx`) is the only way the two are set together: the wordmark, an en dash and the descriptor on one baseline, the capitals of both at one height. It stands in the top bar (also when a page is printed), on the screens before sign-in and, drawn by the sign-in theme, on the pages of the identity provider.
- **Open items from MubinFlow:** the Montserrat licence text is to be confirmed before registration, and no trademark clearance has been done for the UAE register.

### Product naming

| What | English | Arabic |
| --- | --- | --- |
| Family name | MubinFlow | MubinFlow |
| Descriptor | Projects | المشاريع |
| Full name | MubinFlow - Projects | MubinFlow - المشاريع |
| Browser tab | `<page> · MubinFlow` | `<page> · MubinFlow` |

- **One place:** the name is written in `src/brand.ts` and nowhere else in the web app's source. `documentTitle(language, page?)` builds the tab title: the page first, then a short suffix, or the full name when there is no page. `src/brand.test.ts` scans the source and fails on a stray copy.
- **Not renamed:** the repository, the `@pm/*` packages and code identifiers keep their names. This is a display name.
- **The old placeholder** (the `appName` locale key) is removed from both locale files.
- **No web manifest.** The setup had none, and the deployment's content security policy (`default-src 'none'`) would block one. Home-screen icons come from the apple-touch-icon. A manifest is a separate change that also needs a policy change.

## 11. How to change the theme

1. **Add or change a colour** in `src/styles/tokens.css`, in both the light and the dark block. Name it by role, not by look.
2. **Add its pairs** to `src/theme/tokens.test.ts` so contrast is checked.
3. **Use it by name** (`bg-accent-soft`, `text-critical`). Never write a hex, `rgb()`, `hsl()` or a Tailwind palette class (`bg-slate-100`) anywhere else. `src/theme/no-raw-colour.test.ts` fails on all of them outside `tokens.css`.
4. **Run** `pnpm --filter @pm/web test` and look at the result in both themes and in Arabic.

See also `docs/development.md` (Web app, Theme and brand).
