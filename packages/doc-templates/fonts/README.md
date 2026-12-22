# Bundled fonts

Noto Sans and Noto Sans Arabic, regular and bold, under the SIL Open Font License 1.1
(`OFL.txt`; the Debian package's copyright file is `NOTO-COPYRIGHT.txt`).

The files are unmodified copies from `/usr/share/fonts/truetype/noto/` of the pinned renderer
image (`infra/renderer/compose.yaml`), package `fonts-noto-core` 20201225-2. The page footer is
drawn with the image's installed copies, so the two must stay identical: an integration test
compares them after every image bump.

Hashes are pinned in `src/core/fonts.ts`. To replace a file, change its hash there and review
the visual goldens.
