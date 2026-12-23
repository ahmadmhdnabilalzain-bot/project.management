# The demo showcase

Screens for the areas that have a design and example data but no API yet, so
that the demo shows a whole project (ledger L-081). Demo builds only
(`VITE_DEPLOYMENT_PROFILE=demo`). Areas with a real API keep their real screens.

## Rules

1. A production build holds none of it: no code, data or picture.
2. Honest: the page head carries a quiet "Preview" mark. No button does nothing
   or pretends to save. Nothing claims to be checked, signed or approved by a
   real authority.
3. A party sees what the product would show it: the client and the consultant
   never see subcontract money (L-055); the client side sees status and delay of
   the contractor's payment claims, not the amounts (L-062); the developer reads
   variation prices on its own contracts, consultants only that there is one
   (L-086); named workers are
   for their own company (`named-people-privacy.md`), others see counts. One
   test for each rule in your area.
4. Records belong together, and every reference is a link that opens. The dates
   tell one story around today, with some things late, rejected or expiring.
5. Invented only: numbers start with `999-` and never look like an Emirates ID;
   no real company or authority logo; `example.com` addresses; no phone numbers.
   A picture of an ID is a neutral card of our own with the word SPECIMEN. No
   picture of a real person.
6. Pictures are CC0, public domain or drawn by us, each with source and licence,
   WebP, at most 150 KB.
7. Look (L-076): calm, dense enough for an engineer, exact alignment, English
   and Arabic, right to left, 1440 px and tablet, light and dark.

## How it is built

- `apps/web/vite-plugins/showcase.ts` puts the showcase behind the name
  `virtual:showcase` in a demo build and an empty stand-in otherwise, and fails
  a production build that holds a showcase file.
- One route, `/projects/<id>/preview/<area>/<page>/<record>`, serves every area.
- An area is a folder, `apps/web/src/features/showcase/<area>/`, with an
  `area.ts`. It is found by its name: **adding an area edits no shared file.**
- The data is YAML: the files of `demo-seed/` (import
  `demo-seed:<file>.yaml`), or a file of your own beside the page. `day` and
  `*_day` gain `date` and `*_date` counted from today in the UAE, and `{date:N}`
  in a text is written out.
- `docs/design/demo-tower-facts.md` wins where areas disagree. For its working
  days, pass your records through `onWorkingDays` before `resolveSeed`.
- The browser holds what it loads. Where a rule hides an amount, put it in a
  file only its reader loads (`money/data/`: `shared`, `developer`, one per
  contractor) and test the built files (`showcase-money-files.test.ts`).
- Which side is looking comes from the person's party type on the project
  (`useViewer`). It is presentation, not a security boundary: all of the data is
  invented and reaches the browser.

## Add an area

Copy `features/showcase/_example/`; it is a whole area.

1. `area.ts`: `export const area = defineArea({ id, order, moduleId, icon,
   title: { en, ar }, pages: [{ slug, title, isFor?, load }], links? })`. `id`
   is the folder's name. A page left out by `isFor` is absent from the menu and
   answers "not found". Keep this file small: it is in the first chunk. Give the
   area an icon of its own, drawn like the menu's others (`money/money-icon.tsx`).
2. A page: a named export that takes `{ recordId }`. Read the YAML with
   `useSeed(data, parse)`, where `parse` is a zod schema's parse declared outside
   the component.
3. Build it from `../ui`: `ShowcaseHeader`, `Register` (search, filters with
   counts, sort, its own address), `Figures`, `Facts`, `Timeline`, `StatusPill`,
   `Gallery`, `RecordLink`, `LinkedRecords`. Tables are `DataTable`, charts come
   from `@pm/charts` with their table.
4. Words: `locales/{en,ar}.json` in your folder, registered with
   `withNamespace('showcase-<area>', ...)` around the page in its `load`, as any
   lazy feature does. A test fails when the two languages differ.
5. Links: `links(viewer)` returns pairs of `{ ref, title }`. Each pair shows on
   both records. Return only what this viewer may know of.
6. Tests: the rules of rule 3 for your area, and an axe test of each page (see
   `showcase.test.tsx`).

Each area is one group of the side menu, and each of its pages one entry; the
showcase registers them itself.

Area order in the menu: people 20, authority 30, quality and safety 40,
materials 50, site 60, communication 70, money 80.
