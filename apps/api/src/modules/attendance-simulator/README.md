# Attendance simulator

The demo's gates: design [`06-site-attendance.md`](../../../../../docs/design/06-site-attendance.md)
section 13 and [`11-provisional-attendance.yaml`](../../../../../docs/design/demo-seed/11-provisional-attendance.yaml).
It runs only under `DEPLOYMENT_PROFILE=demo`, and production refuses a database that holds its gates.

## Run it

With the API's own environment, on a database seeded by `infra/render/demo/seed.sql`:

```sh
node dist/modules/attendance-simulator/cli/run-simulator.js          # loop after loop
node dist/modules/attendance-simulator/cli/run-simulator.js --once   # the last whole loop, then exit
```

`SIMULATOR_API_URL` says where the API listens (default `http://127.0.0.1:3000`).

## Where to look

| File               | Does                                                                           |
| ------------------ | ------------------------------------------------------------------------------ |
| `scenario.ts`      | What each gate sends in a loop of twenty minutes. Pure and repeatable          |
| `device-client.ts` | Signs a batch as a device does and posts it to the ingest route                |
| `provision.ts`     | The 40 demo workers and two approved gates, through the product's own services |
| `simulator.ts`     | Sends each batch at its time                                                   |

## Troubleshooting

| Log or answer                                                                        | Meaning                                                                                                                             |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| A restart after a long stop                                                          | It goes on with the loop of the moment; missed loops are not sent                                                                   |
| `SIMULATOR_NOT_ALLOWED`                                                              | Not the demo profile, or no `ATTENDANCE_DEVICE_SECRET_SEALING_KEY`                                                                  |
| `simulated gate batch sent` with `duplicate`                                         | The same loop was sent before, for example after a restart                                                                          |
| `simulated gate batch failed`                                                        | That batch is lost; the next one is sent. `err` holds the API's answer or the network fault. With `--once` the command then exits 1 |
| `simulated gate batch sent` with `route: quarantine`                                 | A visitor revoked the gate. That is kept: its scans are stored as quarantined, never trusted                                        |
| Failed batches of one gate only, after it was revoked as lost, stolen or compromised | Those reasons retire its key, so nothing it sends is taken. After a restart the simulator leaves the gate out                       |

## Not built

The camp-gate CSV of the MEP contractor waiting for a second person (it needs the file import of
M10-4a), and any step a person does in the script: confirming the kiosk's events, revoking it.
