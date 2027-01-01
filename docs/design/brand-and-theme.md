# Brand and theme

The product will be called **MubinFlow - Projects**, and its interface follows the visual system of the owner's MubinFlow repository. This page is the reference for that system as it is built into `apps/web`: what the tokens are, where they live, the rules for using them, and the brand rules for the name and the logo.

- **Source of the look:** the MubinFlow repository, commit `9f098ff`. Only its visual system and brand were taken. None of its features were.
- **Where it lives here:** `apps/web/src/styles/tokens.css` is the single place colours are written. `apps/web/src/brand.ts` is the single place the product name is written.
- **Held by tests:** `src/theme/tokens.test.ts` (contrast, hue and palette rules), `src/theme/no-raw-colour.test.ts` (no colour written outside the tokens file) and `src/brand.test.ts` (no stray copy of the name).

## 1. Principles

The look is "Daylight Gallery" (L-085), built for the PC first.

- Ground and ink. The page is the ground; content sits on it with hairlines, not in boxes.
- The action is ink: the primary button, selection and links carry no colour.
- One yellow, one meaning: now, or it waits for you. It is never a decoration or a warning.
- Status colours are apart from the brand and always come with a word.
- Registers and viewers are compact and still: no glass, no movement, no daylight behind them.

## 2. Colour tokens

`apps/web/src/styles/tokens.css` is the only place colours are written.

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `canvas` / `ink` | `#f4f6f8` / `#10151c` | `#10151c` / `#f4f6f8` | Ground and words |
| `shade` | `#e3e7ed` | `#08080a` | Recess |
| `text-muted`, `text-faint` | `#434c59`, `#5b6471` | `#aeb7c4`, `#8c96a5` | Second and quiet words |
| `accent` | ink | paper | The action |
| `now` | `#f7c948` | `#f7c948` | The bar, the current step and stage |
| `now-text` | `#7a5c0c` | `#f7c948` | The yellow as words and as the focus ring |
| `positive`, `info`, `attention`, `critical` | green, blue, orange, red | lighter steps | Approved, with comments, revise, late or rejected |

`--metal`, `--glass`, `--daylight` and `--lift` are plain variables behind the classes
`metal-edge`, `glass`, `daylight` and `glide`.

## 3. Elevation

A card is a section of the ground under a hairline, with no fill and no shadow. Only what floats lifts (menus, dialogs), and the one glass pane of a page.

## 4. Radii, spacing and layout

Controls 4 px, panels 8 px, the glass pane 16 px. Table rows are 44 to 48 px.
The slab is 56 px high on a main page, a button 40 px in a register.

## 5. Typography

Inter (one variable file, Latin subset, with the optical-size axis for large words), Alexandria for
Arabic (L-063). Words are weight 500 and tracked tighter as they grow; Arabic is never tracked.

## 6. Focus, motion and reduced motion

The focus ring is `focus`, 2 px with a 2 px gap. Movement is on the home and sign-in only: the
light on the glass, transform and opacity, none with reduced motion.

### How an area page uses the new parts

1. Import from `components/ui/daylight`, by name, not from the index.
2. A main page: title `text-2xl` or `text-3xl`, one sentence, one row of large figures
   (`text-4xl`, label above, note below), then the list on the ground with hairlines.
3. `Waits` with `isWaiting` only for what waits for this person; `Slab` for the one next step.
4. `GlassPane` for at most one or two things a page is about; never in a table or a form.
5. `StageRing` and `StageLine` take the same `stages` (`done`, `now`, `open`).
6. `Print` frames a photograph; `Badge` is a dot and a word, and the tone says which.
7. Red only for late or failed. A count alone is ink.
8. Wrap the top of a main page in `daylight`; never a register.
9. Use token names only; `bg-accent` is ink.
10. Check 1440 and 834, English and Arabic, light and dark.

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

The same test also holds the design rules: the action colours stay ink, the yellow stays one colour and reads as words, status hues stay in their bands, nothing is purple, greys are neutral, every dark token that must differ does, dark shadows are hairlines, and the default palette is gone.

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
- **The lockup:** `Lockup` (`src/components/ui/wordmark.tsx`) is the only way the two are set together: the wordmark, an en dash and the descriptor on one baseline and at one scale. "Projects" is drawn in the letters of "Flow" (Montserrat Light, SIL Open Font License), so the three read as one logo (L-097); the Arabic word, or the descriptor of a client's own copy, is type of the same size in Alexandria. It stands in the top bar (also when a page is printed), on the screens before sign-in and, drawn by the sign-in theme, on the pages of the identity provider.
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
