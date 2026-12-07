# pm-platform Helm chart

Installs the project-management platform on Kubernetes or OpenShift: the API, the web edge and a database-migration hook. It is the client-production packaging from [ADR-0012](../../../docs/decisions/0012-deployment-targets-and-portability.md). AWS stays the reference target; this chart runs anywhere that offers the portable contract.

## What the chart does not install

Every backing service is **external** and provided by the client. There are no PostgreSQL, Keycloak, Valkey or object-store sub-charts, on purpose: each client has its own operations rules, and a database inside a release is a data-loss risk.

| Service           | Requirement                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL        | Version 16 or newer, row-level security, logins `pm_app` (runtime, no `BYPASSRLS`), `pm_relay` (event relay, no `BYPASSRLS`) and `pm_migrator` (schema owner, direct connection), plus the `NOLOGIN` role `pm_identity` (owner of the identity lookup function; `pm_migrator` must be a member, or the migration job fails). Create them as in `infra/docker/postgres/init/01-roles.sql` |
| Object storage    | S3 API with object lock on the bucket                                                                                                                                                                                                                                                                                                                                                    |
| Identity provider | OIDC. A confidential client for the API (the backend-for-frontend). The web image's public client is baked into the image                                                                                                                                                                                                                                                                |
| Valkey            | Redis-compatible, `noeviction`, with a password                                                                                                                                                                                                                                                                                                                                          |
| SMTP              | A relay that accepts authenticated submission                                                                                                                                                                                                                                                                                                                                            |

## Images

Two images, built from the repository root:

- **API** (`apps/api/Dockerfile`). It also runs the migration Job (`node migrate.mjs`).
- **Web** (`apps/web/Dockerfile`): the static app behind Caddy, which proxies `/api/*` to the API so the browser sees one origin. The OIDC authority is a **build argument** (`VITE_OIDC_AUTHORITY`), so build this image per deployment and use `VITE_DEPLOYMENT_PROFILE=production`.

Set `image.api.repository` and `image.web.repository`. In production set `image.*.digest` (`sha256:...`); a digest wins over a tag. An empty tag means the chart `appVersion`.

## Secrets the release needs

Create these in the release namespace before installing. The chart only references them: `values.yaml` holds names and keys, never values. The key names below are the defaults; each can be changed in values.

| Secret (name is yours)               | Keys                                                                                                                                                                   | Goes to            |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| `database.app.secretRef`             | `DATABASE_URL`                                                                                                                                                         | API                |
| `database.migrator.secretRef`        | `DATABASE_MIGRATION_URL`                                                                                                                                               | migration Job only |
| `objectStorage.credentialsSecretRef` | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`                                                                                                                             | API                |
| `oidc.clientSecretRef`               | `OIDC_CLIENT_SECRET`                                                                                                                                                   | API                |
| `valkey.urlSecretRef`                | `VALKEY_URL`                                                                                                                                                           | API                |
| `session.valkeyUrlSecretRef`         | `SESSION_VALKEY_URL` (a separate Valkey; `session.valkeyMaxmemoryPolicy` must stay `noeviction`, the schema refuses any other value, and the API checks it at startup) | API                |
| `session.keyEncryptionKeySecretRef`  | `SESSION_LOCAL_KEK` (base64 of 32 random bytes)                                                                                                                        | API                |
| `session.ipPepperSecretRef`          | `AUTH_IP_PEPPER` (16 or more characters)                                                                                                                               | API                |
| `smtp.authSecretRef`                 | `SMTP_USERNAME`, `SMTP_PASSWORD`                                                                                                                                       | API                |

Keep the migrator Secret separate from the runtime one so the API's service account, the namespace's other users and your secret-store policy can never see the schema owner's login. The API refuses to start if `DATABASE_MIGRATION_URL` reaches it, and the migration runner refuses any login other than `pm_migrator` or a pooled endpoint.

## Production installs cannot start yet

The API refuses `SESSION_KEY_PROVIDER=local` in the production profile (ADR-0011 provider requirement 4), and the only key provider that exists is `local`. Until the managed key adapter (KMS or Vault Transit port) ships in the next slice of the auth-session module, a production install **cannot start**. This is the intended fail-closed behaviour, not a defect: the chart does not set a provider, so a production release stops at startup with an error that names ADR-0011.

## Install

```sh
helm install pm ./infra/helm/pm-platform -n pm --create-namespace -f my-values.yaml
```

`my-values.yaml` must set the images, the five external services, `session.publicOrigin` and the exposure (`ingress` or `route`). The chart validates it against `values.schema.json`: an unknown key, a missing endpoint, a non-`https` issuer or an ingress without a host stops the install with a message. `helm install` without values fails by design.

What happens, in order:

1. A `pre-install` hook creates a ServiceAccount, then the migration Job. The Job runs `node migrate.mjs` as `pm_migrator`. If it fails, the release is not installed.
2. The API and web Deployments start. The API's readiness probe (`/api/ready`) stays red until PostgreSQL answers.
3. The Ingress or Route publishes the **web edge only**. The API Service is `ClusterIP` and a NetworkPolicy lets only the web pods reach it.

## Security posture

- **OpenShift `restricted-v2`.** Every pod sets `runAsNonRoot`, `allowPrivilegeEscalation: false`, `capabilities.drop: [ALL]`, `seccompProfile: RuntimeDefault` and `readOnlyRootFilesystem: true`. No `runAsUser`, `runAsGroup` or `fsGroup` is set: OpenShift assigns a UID from the namespace range with group 0. The images carry numeric users (1000 and 10001) so plain Kubernetes can also verify `runAsNonRoot`. Writable paths are an `emptyDir` on `/tmp` only.
- **No token.** `automountServiceAccountToken: false` on every ServiceAccount and pod.
- **Network.** Default-deny for the namespace plus explicit allows. Ingress controller to web, web to API, API to DNS and to the external services on the listed ports. Set `networkPolicy.egress.externalCidrs` to the client's real subnets (required). On first install the policies do not exist yet when the migration hook runs, so that one Job is unrestricted once.
- **Forwarded headers.** `config.trustProxyHops` is 2 (ingress or router, then the Caddy edge). Do not publish the API Service by hand: a direct client could forge `X-Forwarded-For`.
- **Ingress controller label.** `networkPolicy.ingressFrom` defaults to the OpenShift router namespace label (`network.openshift.io/policy-group: ingress`). On other clusters override it, or the web pods get no traffic:

  ```yaml
  # ingress-nginx
  networkPolicy:
    ingressFrom:
      namespaceSelector:
        matchLabels:
          kubernetes.io/metadata.name: ingress-nginx
  ```

  For another controller use the label of its namespace (`kubectl get ns --show-labels`), and add `podSelector` next to `namespaceSelector` to narrow it to the controller's pods.

- **Egress to the external services.** The ports follow your values: `database.port`, `valkey.port`, the port of `objectStorage.endpoint` and `oidc.issuerUrl` (443 or 80 unless the URL names one) and `smtp.port`. List the client's subnets in `networkPolicy.egress.externalCidrs`. The chart refuses to render with it empty; `networkPolicy.egress.allowAnyExternalEgress: true` is the explicit opt-in to any address (listed ports only).

## OpenShift notes

- Use `route.enabled: true` (edge TLS, plain HTTP redirected) instead of `ingress`. They are alternatives.
- Do not add a custom SCC or `anyuid`. The chart needs none.
- Images must be pullable from the cluster: set `image.pullSecrets`, or mirror them to the internal registry.
- DNS inside OpenShift answers on 5353 behind port 53; both are allowed by default (`networkPolicy.dnsPorts`).

## Upgrade and rollback

```sh
helm upgrade pm ./infra/helm/pm-platform -n pm -f my-values.yaml --set image.api.digest=sha256:... --set image.web.digest=sha256:...
helm rollback pm <revision> -n pm
```

- Each upgrade runs the migration Job first (`pre-upgrade`). If it fails, nothing rolls out and the old version keeps serving.
- Migrations are **forward-only**. A rollback returns the Deployments to the older image but does **not** undo the schema. Migrations must therefore stay backward compatible for one release (expand, then contract), and a restore from backup is the only way back across a destructive change.
- Deployments roll one pod at a time with no capacity loss (`maxUnavailable: 0`). A PodDisruptionBudget keeps one pod of each during node drains.
- `helm history pm -n pm` lists revisions. The finished migration Job is deleted after `migration.ttlSecondsAfterFinished` (default 1 hour); read its log with `kubectl logs job/<release>-pm-platform-migrate` before then.

## Checking the chart

```sh
make helm-check
```

Needs `helm` 3 and `kubeconform` on `PATH` (or `HELM_BIN` and `KUBECONFORM_BIN`). It lints the chart, renders it with `ci/ci-values.yaml`, validates every object in strict mode, and asserts the restricted-v2 settings, the one-Job rule for the migrator Secret and the strict schema. With `CI=true` a missing binary fails the run.

## Known gaps

- CI has no Docker here, so no job yet runs `docker run --user 12345:0` against the built images to prove they start under an arbitrary UID with a read-only root. Add it to the CI image-build job.
- The API does not read the OIDC, Valkey and SMTP variables yet; the chart passes them so the contract is fixed. Until the auth-session and outbox modules land they have no effect.
- No ServiceMonitor, no Prometheus rules and no log shipper: the client's platform provides them.
- Disaster recovery of the external services is the client's, as ADR-0012 sets out.
