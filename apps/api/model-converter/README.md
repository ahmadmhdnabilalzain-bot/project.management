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
mkdir -p out-folder
node model-converter/convert_ifc.mjs in.ifc out-folder 120000 1500000 250000
```

`pnpm --filter @pm/api exec vitest run src/platform/documents/model` runs it confined, as the
worker does.

## Limits and memory

The limits are the defaults in `ifc-converter.ts`. The worker's default memory limit is 1,280 MiB,
and a converter that outgrew it would take the whole worker with it. So the kernel refuses the
converter more than 1,280 MiB of written memory (`prlimit --data`); what it was refused ends as
`TOO_LARGE`. The address space (`--as`, 4 GiB) only bounds what is reserved, not what is used.

Measured on one cloud machine with generated box columns (peak memory of the converter):

| File | Result | Peak |
| --- | --- | --- |
| 10 columns | converted | 152 MB |
| 50,000 columns | converted | 506 MB |
| 100,000 columns, 53 MB of IFC, 75 MB of parts | converted | 654 MB |
| 150,000 columns | `TOO_LARGE` | 700 MB |
| A 1.6 MB file that lists one shape 400,000 times | `TOO_LARGE` | 549 MB |
| An 8 MB file that lists one shape 2,000,000 times | `TOO_LARGE` | 579 MB |

Without the limits the last file reached 2,995 MB. The worker itself held 255 MiB at rest, and an
upload it reads is at most 100 MiB by default: together with the converter, about 1,055 MiB. That
is under the limit for these files. At their caps, though, the converter (1,280 MiB) and a PDF's
canonical copy (768 MiB) can run at the same moment beside the worker (255 MiB) and an upload
(100 MiB), about 2,400 MiB: set 3 GiB wherever models are converted, and 4 GiB where DXF drawings
(1 GiB) are converted too. Real models are not measured.
