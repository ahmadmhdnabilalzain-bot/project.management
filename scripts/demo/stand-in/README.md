# Stand-in for Render (kept at handover, not maintained)

`rehearse.py` answers the calls of `render_up.py` by running the parts in local Docker.
Its paths are hard-coded to the machine it was written on, and it has no tests: adapt it before use.

It needs: the images built as in `build.sh` (which expects a `pm-node-ca` base image holding the
container's proxy certificate), a throwaway certificate for `web.demo.test`, `auth.demo.test` and
`files.demo.test` in `tls/` beside it, and those three names in `/etc/hosts`.

Commands: `python3 rehearse.py up [--only a,b | --from step]`, `check`, `data`, `age`, `save`,
`reset`, `off`, `on`. The database passwords in it are dummies for the local container.
