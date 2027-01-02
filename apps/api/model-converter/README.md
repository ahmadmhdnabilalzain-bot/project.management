# The IFC converter

Turns one IFC file into a manifest and one glTF part per storey
([design](../../../docs/design/model-viewer.md)). The worker runs it as a confined child process
(`src/platform/documents/model/ifc-converter.ts`); nothing else may.

| File | Does |
| --- | --- |
| `convert_ifc.mjs` | Arguments, limits and exit codes. Prints nothing: a message could quote the file. |
| `read-ifc.mjs` | Reads shapes and, of each element, only its identifier, class, name, tag and storey. |
| `write-parts.mjs` | Groups elements into parts and writes them as GLB. |

Exit codes: `0` done, `2` not an IFC file that can be read, `3` nothing to show, `4` too large.
Any other end is a defect of ours (`FAILED`), a limit (signal) or a stop from outside.

To run one by hand, with a file that holds no client data:

```sh
node model-converter/convert_ifc.mjs in.ifc out-folder 300000 5000000 250000
```

`pnpm --filter @pm/api exec vitest run src/platform/documents/model` runs it confined, as the
worker does.
