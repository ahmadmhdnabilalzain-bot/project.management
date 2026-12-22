# @pm/client-config

Loader and validation for the client folder (`client/`, decisions L-059 and L-060). The guide
for people is `client/README.md`; a complete example folder is `example/`.

| Function | Who calls it | Reads |
| --- | --- | --- |
| `loadClientSettings(dir)` | anything that needs only names and switches | `settings.json`, `modules.json` |
| `loadClientBranding(dir, master)` | the API at startup, the web build; later documents and e-mails | all of the above, plus labels, colours and logo |

Both throw `ClientConfigError`, which lists every problem with its file and key.

Symbolic links inside the folder are refused, so it cannot be mounted from a Kubernetes
ConfigMap: copy it into the image, as the Dockerfiles do.
