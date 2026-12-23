# A demo installation

A demo installation holds made-up records and is never a client's. It is marked when it is made,
and only an empty installation can be marked: the database refuses the mark once a company exists.

## Make it

1. Set `DEPLOYMENT_PROFILE` to `demo`, migrate the database and run the role script, as for any
   installation.
2. Create the first administrator with `--demo` added to the command of
   [the first administrator](first-administrator.md). The host company is the demo's developer.
3. In the same shell, with the same variables:

```sh
node dist/installation-setup/cli/seed-demo.js
```

In a checkout: `pnpm --filter @pm/api seed:demo`.

It fills the installation lists, then writes the demo calendar, the demo companies, the project
`LH` with its work packages, its contracts, its site roster and its responsibility matrix. A second
run adds nothing, so run it again if it stopped part way.

## What it does not write

- **Drawings and submittals:** they need real files in storage, and no seed makes them yet.
- **Progress:** the configuration, weights and baseline of a project can be written by no login of
  an installation yet.
- **Logins and passwords:** no demo person can sign in. Invite whoever shows the demo.

## Refusals

| Exit code | Meaning | What to do |
| --- | --- | --- |
| 0 | done | |
| 1 | `NOT_A_DEMO`: no mark, or `DEPLOYMENT_PROFILE` is not `demo` or `local`. Nothing was written | a client's installation never takes demo records |
| 2 | bad configuration or a failure | fix what the log names, and run again |
