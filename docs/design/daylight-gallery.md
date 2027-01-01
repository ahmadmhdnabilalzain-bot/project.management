# Daylight Gallery for the PC: binding brief

The owner chose option B of a design page (ledger L-085). The source is a page of the owner that is not in this repository. The page is a phone. We build it for the PC first (1440 and 1920), then tablet (834). Read it as a design system, not as a layout to stretch.

## What carries over exactly

- **Ground and ink.** Light: ground #F4F6F8, shade #E3E7ED, ink #10151C, second ink #434C59, quiet #5B6471. Dark: ground #10151C, shade #08080A, ink #F4F6F8, second #AEB7C4, quiet #8C96A5. A soft shaft of daylight (yellow at 9 to 10 %) behind the top of a main page.
- **One yellow, #F7C948, one meaning: now, or it waits for you.** The 4 px bar beside a heading, the current step, the current stage. As text on light use #7A5C0C. Never a decoration, never a warning colour.
- **The action is ink.** Primary button: the slab, ink on light, paper on dark, radius 4, 56 px on a main page, 40 px in a register, arrow at the end. Secondary: underlined text or a hairline button. No green buttons any more.
- **Words.** Inter with its display cut, weight 500, tight tracking (-.035em on large sizes). Arabic stays Alexandria (L-063) with no negative tracking and more leading. Exact-pinned packages, licence text shipped, Latin subset, no CDN.
- **Glass with a metal edge** (`--metal` gradient border, radius 16) for the one or two things that matter on a page.
- **The ring** with four parts, **the line** with four steps under it, **the sequence** with markers, **the exhibit** (a figure at 72 to 104 px with a sentence beside it), **the print** (a picture in a metal frame).
- **Statuses** as a dot and a word in ink. Icons at 24 px with a stroke of 1.25 to 1.5.

## What changes for the PC and for construction

1. **Project home (developer and consultant each their own).** Left: "Welcome, name", the project name very large, what waits for the person with the yellow bar and one slab button. Right: the glass pane with the ring. Its four parts are the four stages: Design, Tender, Construction (now), Handover, the date line and the line below it. Under it the exhibits: progress 54.5 % with "planned 60.9 %", late items, next milestone; then the areas as an index of rows in two or three columns with the count at the end, not as boxes; then the latest site pictures as prints.
2. **Main page of an area:** title 48 to 56 px, one sentence, one exhibit row, then the list on the ground with hairlines.
3. **Registers, tables, forms, the drawing viewer: compact.** Title 32 to 40 px, 14 px text, rows of 44 to 48 px, sticky head, hairlines, no glass, no blur, no movement, no daylight behind text. An engineer works here all day. 25 rows must fit where 25 fit today.
4. **Colours of statuses stay apart from the brand:** approved green, approved with comments blue, revise orange, rejected and late red, always with a word. Late is red, waiting for you is yellow. The stamp, the review sheet and all printed pages do not change.
5. **Movement:** only on the project home and on sign-in, at most two things, slow, transform and opacity only, off with reduced motion. No tilt that makes text blur.
6. **Side menu:** on the ground without a box, thin icons, the current item in ink with a short 2 px line, groups by hairline. Header: logo, project, English and العربية as words, bell, person.
7. **Never:** purple, gradients on text, shadows on every card, centred paragraphs, a page that is only empty space. The first screen at 1440 x 900 must show something useful, not only a title.

## How it is built

- In the shared places only: `styles/tokens.css`, `styles/index.css`, `components/ui/*`, `components/widgets/*`, `app` frame. Pages use names of tokens, so they follow. Keep the names of tokens where the meaning stays; where `accent` meant "primary" it becomes ink; add `now`, `now-text`, `metal`, `glass`, `daylight`.
- New shared parts: `Slab`, `GlassPane`, `StageRing`, `StageLine`, `Exhibit`, `Print`, `IndexList`, `Waits`. Logical directions, English and Arabic, both themes.
- `tokens.test.ts` holds the old green rule: replace that rule by the new one, and keep every contrast check at AA. No check is dropped.
- `docs/design/brand-and-theme.md` describes the new look. The first load stays within 200 KB.
