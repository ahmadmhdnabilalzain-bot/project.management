# Third-party software

The converter reads IFC files with **web-ifc**, used unmodified as published on npm (version: see
`apps/api/package.json`).

- Licence: Mozilla Public License 2.0. The full text is in `node_modules/web-ifc/LICENSE.md`, which
  the worker's image holds.
- Source: <https://github.com/ThatOpen/engine_web-ifc>

Changing a file of web-ifc would oblige us to publish that file's source. Do not patch it in place.
