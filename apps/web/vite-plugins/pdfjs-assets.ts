import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, extname, join } from 'node:path';
import type { Plugin } from 'vite';

// pdf.js loads its image decoders, character maps and substitute fonts at run time. They are
// served from our own origin, under a versioned path so that they can be cached for ever.

const FOLDERS = {
  wasm: /^(jbig2|openjpeg|qcms)/,
  // The profile that CMYK colours are read through, with its licence.
  iccs: /\.icc$|^LICENSE/,
  cmaps: /\.bcmap$/,
  standard_fonts: /\.(pfb|ttf)$|^LICENSE/,
} as const;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
};

export function pdfjsAssets(): Plugin {
  const manifest = createRequire(import.meta.url).resolve('pdfjs-dist/package.json');
  const { version } = JSON.parse(readFileSync(manifest, 'utf8')) as { version: string };
  const base = `assets/pdfjs-${version}`;
  const files = new Map(
    Object.entries(FOLDERS).flatMap(([folder, wanted]) =>
      readdirSync(join(dirname(manifest), folder))
        .filter((name) => wanted.test(name))
        .map((name) => [`${base}/${folder}/${name}`, join(dirname(manifest), folder, name)]),
    ),
  );
  return {
    name: 'pm-pdfjs-assets',
    generateBundle() {
      for (const [fileName, source] of files) {
        this.emitFile({ type: 'asset', fileName, source: readFileSync(source) });
      }
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const path = (request.url ?? '').split('?')[0]?.slice(1) ?? '';
        const source = files.get(path);
        if (!source) {
          next();
          return;
        }
        response.setHeader(
          'content-type',
          CONTENT_TYPES[extname(path)] ?? 'application/octet-stream',
        );
        response.end(readFileSync(source));
      });
    },
  };
}
