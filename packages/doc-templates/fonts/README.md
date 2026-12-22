# Bundled fonts

The typefaces of documents (ADR-0017 D2, L-063). All are under the SIL Open Font License 1.1,
free for commercial use, unmodified, and pinned by hash in `src/core/fonts.ts`, where each
family names its licence file. A test fails on an unlisted font or a missing licence.

| Files | Role | Source | Licence |
| --- | --- | --- | --- |
| `IBMPlexSans_*` | Latin text and digits | npm `@expo-google-fonts/ibm-plex-sans` 0.4.1 | `OFL-IBMPlexSans.txt` ("Plex" is a Reserved Font Name: never modify) |
| `Alexandria_*` | Arabic | npm `@expo-google-fonts/alexandria` 0.4.2 | `OFL-Alexandria.txt` |
| `NotoSans-*`, `NotoSansArabic-*` | Fallback for a missing glyph | Debian `fonts-noto-core` 20201225-2, from the renderer image | `OFL-Noto.txt`, `NOTO-COPYRIGHT.txt` |

The two packages carry the Google Fonts builds, which the web app also uses (as web subsets).
To replace a file, change its hash in `src/core/fonts.ts` and review the visual goldens.

## Arabic vowel marks

The Arabic faces render with `ccmp` off (`src/core/fonts.ts`): composed marks have no Unicode
mapping and drop out of the PDF's text. In Alexandria, kasra and kasratan with a shadda then
sit below the letter instead of under the shadda. Both placements are standard. Before and after:
[`docs/design/pdf-arabic-marks.png`](../../../docs/design/pdf-arabic-marks.png).
