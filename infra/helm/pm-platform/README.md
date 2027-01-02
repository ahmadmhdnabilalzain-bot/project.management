# pm-platform Helm chart

Installs the project-management platform on Kubernetes or OpenShift: the API, the web edge, the event relay and worker, and a database-migration hook. It is the client-production packaging from [ADR-0012](../../../docs/decisions/0012-deployment-targets-and-portability.md). AWS stays the reference target; this chart runs anywhere that offers the portable contract.

## What the chart does not install

Every backing service is **external** and provided by the client, except the key store, which the chart can also run (see [Key store](#key-store)). There are no PostgreSQL, Keycloak, Valkey or object-store sub-charts, on purpose: each client has its own operations rules, and a database inside a release is a data-loss risk.

| Service | Requirement |
| --- | --- |
| PostgreSQL | Version 16 or newer, row-level security, database roles created before the install, including `pm_attachment_sweeper` and the `NOLOGIN` role `pm_identity`: see [Database roles](#database-roles) |
| Object storage | S3 API with object lock on the bucket |
| Identity provider | OIDC. A confidential client for the API (the backend-for-frontend). |
| Valkey | Redis-compatible, `noeviction` with a non-zero `maxmemory` (the relay refuses to start without both), with a password |
| SMTP | A relay that accepts authenticated submission |

## Database roles

Create these before the first install. The migrations grant to them but do not create them, so a missing role fails the migration Job and the release is not installed.

| Role | Used by | Requirement |
| --- | --- | --- |
| `pm_migrator` | migration Job | Owns the database and schema `public`; direct connection |
| `pm_app` | API | `CONNECT` and schema `USAGE`; not an owner; no `SUPERUSER` or `BYPASSRLS` |
| `pm_relay` | event relay | As `pm_app`; table privileges come from the migrations |
| `pm_timer` | worker, for the workflow timers and the payment claim reminders (`WORKFLOW_TIMERS=off` stops both) | A login; read-only on the timer tables and a few claim columns; member of no other role; no `BYPASSRLS` |
| `pm_auditor` | worker, for the daily audit verification | A login; reads the audit log and writes nothing; member of no other role; no `BYPASSRLS` |
| `pm_workflow_definer` | owner of the two work-item functions | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_installation_definer` | owner of the functions that count tenants | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_provisioning_definer` | owner of the first-administrator function | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_grant_definer` | owner of the record-grant functions | `NOLOGIN`; `pm_migrator` is a member; owns the schema `pm_grants`, with `USAGE` on it for `pm_app` |
| `pm_identity` | owner of the identity lookup function | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_notification_definer` | owner of the function that tells the planner who muted a class | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_contract_definer` | owner of the functions that write contract parties | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_roster_definer` | owner of the function that counts the people deployed on a project | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_hse` | owner of the function that records who an injured person is | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_tender_party` | owner of the functions that write and read tender membership | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_chat` | owner of the functions that say who is a member of a conversation and who may be admitted | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |
| `pm_assistant_purge` | owner of the function that removes assistant conversations past their retention | `NOLOGIN`; `pm_migrator` is a member, so it can hand over ownership |

[`infra/neon/01-app-roles.sql`](../../neon/01-app-roles.sql) creates them all with these properties and checks the result. It is written for Neon and uses only standard PostgreSQL 16+: run it with `psql` as an administrator connected to the application database, with `PM_MIGRATOR_PASSWORD`, `PM_APP_PASSWORD`, `PM_RELAY_PASSWORD`, `PM_ATTACHMENT_SWEEPER_PASSWORD`, `PM_TIMER_PASSWORD` and `PM_AUDITOR_PASSWORD` in the environment (see the header of the file). A failed migration Job logs the SQLSTATE and the server's message, and names a missing role in `missingRole`.

An existing database gains a new role only when the script is run again. Run it before upgrading to a release that adds one, such as `pm_chat`, or the migration Job fails.

## One installation, one tenant

A release serves one client. The database refuses a second tenant, and the API, relay and worker outside the `local` and `demo` profiles refuse to start, or stop, on a database that holds or would take two. A refused pod exits with 1 and restarts until the database is put right; the relay and worker log `STARTUP_FAILED` at start and `INSTALLATION_REFUSED` later, with the reason. See [the development guide](../../../docs/development.md#one-installation-one-tenant).

## Images

Two images, built from the repository root:

- **API** (`apps/api/Dockerfile`). It also runs the migration Job (`node migrate.mjs`).
- **Web** (`apps/web/Dockerfile`): the static app behind Caddy, which proxies `/api/*` to the API so the browser sees one origin. Sign-in is configured on the API, not here; build this image with `VITE_DEPLOYMENT_PROFILE=production`.

Set `image.api.repository` and `image.web.repository`. In production set `image.*.digest` (`sha256:...`); a digest wins over a tag. An empty tag means the chart `appVersion`.

The API image carries its release and commit (build arguments `APP_VERSION` and `APP_COMMIT`), and the chart does not set them. An image built without them refuses to start under this chart, which runs the production profile; the relay and the worker run the same image and get the same `CLIENT_NAME`. When the client folder of the images names a client, `config.clientName` must equal its `client.slug`. Signed-in tenant administrators read them at `GET /api/health/details`.

## Secrets the release needs

Create these in the release namespace before installing. The chart only references them: `values.yaml` holds names and keys, never values. The key names below are the defaults; each can be changed in values.

| Secret (name is yours) | Keys | Goes to |
| --- | --- | --- |
| `database.app.secretRef` | `DATABASE_URL` | API, worker, republish Job |
| `database.relay.secretRef` | `EVENTS_RELAY_DATABASE_URL` | relay, republish Job |
| `database.timer.secretRef` | `WORKFLOW_TIMER_DATABASE_URL` (login `pm_timer`) | worker only; not needed with `worker.workflowTimers: false` |
| `database.auditor.secretRef` | `AUDIT_VERIFY_DATABASE_URL` (login `pm_auditor`) | worker only |
| `events.signingKey.secretRef` | `EVENTS_SIGNING_PRIVATE_KEY` | relay, republish Job |
| `database.migrator.secretRef` | `DATABASE_MIGRATION_URL` | migration Job only |
| `database.attachmentSweeper.secretRef` | `ATTACHMENT_SWEEPER_DATABASE_URL` | sweeper CronJob only |
| `objectStorage.credentialsSecretRef` | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | API |
| `objectStorage.uploadCredentialsSecretRef` | `S3_UPLOAD_ACCESS_KEY_ID`, `S3_UPLOAD_SECRET_ACCESS_KEY` | API, to sign uploads |
| `objectStorage.sweepCredentialsSecretRef` | `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | worker, for the orphan sweep |
| `objectStorage.documentCredentialsSecretRef` | `S3_DOCUMENT_ACCESS_KEY_ID`, `S3_DOCUMENT_SECRET_ACCESS_KEY` | worker, for the document jobs |
| `objectStorage.auditAnchorCredentialsSecretRef` | `AUDIT_ANCHOR_S3_ACCESS_KEY_ID`, `AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY` | worker, for the audit anchors; only with `auditAnchorBucket` |
| `oidc.clientSecretRef` | `OIDC_CLIENT_SECRET` | API |
| `identityAdmin.clientSecretRef` (optional) | `IDENTITY_ADMIN_CLIENT_SECRET` | worker only |
| `valkey.urlSecretRef` | `VALKEY_URL` | API, relay, worker, republish Job |
| `session.valkeyUrlSecretRef` | `SESSION_VALKEY_URL` (a separate Valkey; `session.valkeyMaxmemoryPolicy` must stay `noeviction`, the schema refuses any other value, and the API checks it at startup) | API |
| `keyStore.caSecretRef` | `ca.crt` | API and key guard, as a file |
| `keyStore.sessionTokenSecretRef` | `token` (policy `pm-sessions`) | API, as a file |
| `keyStore.guard.backupTokenSecretRef` | `token` (policy `pm-backup`) | Key guard, as a file |
| `keyStore.escrowKeySecretRef` | `escrow.key` from the key ceremony | API, as a file |
| `keyStore.dataTokenSecretRef` | `token` (policy `pm-person-data`) | API, as a file |
| `session.ipPepperSecretRef` | `AUTH_IP_PEPPER` (16 or more characters) | API |
| `smtp.authSecretRef` | `SMTP_USERNAME`, `SMTP_PASSWORD` | Key guard |
| `attendance.sealingKey.secretRef` (optional) | `ATTENDANCE_DEVICE_SECRET_SEALING_KEY` | API |

### TLS to PostgreSQL, Valkey and object storage

In the production profile every process refuses to start on a database, Valkey or object storage URL without verified TLS, and on `NODE_TLS_REJECT_UNAUTHORIZED=0`. The message names the setting, never the URL.

| URL | Must have | Only for a server inside the same private cluster |
| --- | --- | --- |
| every database URL, the migration Job's included | `sslmode=verify-full`, once (`require` and the other modes are refused) | `database.allowPlaintext: true` (`DATABASE_ALLOW_PLAINTEXT`) |
| `VALKEY_URL` | starts with `rediss://`, no `tls` parameter | `valkey.allowPlaintext: true` (`VALKEY_ALLOW_PLAINTEXT`) |
| `SESSION_VALKEY_URL` | the same | `session.valkeyAllowPlaintext: true` (`SESSION_VALKEY_ALLOW_PLAINTEXT`) |
| `objectStorage.endpoint` (`S3_ENDPOINT`, API and worker; empty means AWS S3) | starts with `https://` | `objectStorage.allowPlaintext: true` (`S3_ALLOW_PLAINTEXT`) |

An opt-out accepts any URL for that server, so the platform's network must protect the traffic. The certificate must match the host name and chain to a certificate authority that Node.js already trusts. **The chart cannot mount a private one yet**, which also covers providers that sign with their own authority.

### Object storage identities

Create four storage identities, each with its own access key, and attach to each the policy document from the repository with `__BUCKET__` replaced by your bucket name. The API refuses to start if the upload identity is missing or equals the first one.

| Identity | Policy | What it may do |
| --- | --- | --- |
| `credentialsSecretRef` | [`infra/storage/api-policy.json`](../../storage/api-policy.json) | list the bucket; read and delete objects; write under `t/` |
| `uploadCredentialsSecretRef` | [`infra/storage/upload-policy.json`](../../storage/upload-policy.json) | `PutObject` under `pending/`, nothing else |
| `sweepCredentialsSecretRef` | [`infra/storage/sweep-policy.json`](../../storage/sweep-policy.json) | list the bucket; delete objects under `pending/` and `t/`; read and write nothing |
| `documentCredentialsSecretRef` | [`infra/storage/document-policy.json`](../../storage/document-policy.json) | read objects under `t/`; write, and so also overwrite, under `t/…/stored/`. The worker reads files with it for the document jobs and the virus scan |

**Audit anchors.** Set `objectStorage.auditAnchorBucket` to a second bucket, created with object lock (it can only be switched on at creation; AWS: `aws s3api create-bucket --object-lock-enabled-for-bucket`), and give a further identity [`infra/storage/anchor-policy.json`](../../storage/anchor-policy.json) on it: it writes and reads anchors and deletes nothing. It is required before the first client goes live. Without it the worker still verifies the audit chain and warns that nothing is anchored ([runbook](../../../docs/runbooks/audit-chain-verification.md)).

**The virus scanner.** Every installation runs ClamAV in its own pod (`virusScanner`), and the API does not start without it. It needs about 1 GiB of memory at rest and has a hard limit of 2.5 GiB; it reaches its signature source on port 443 and nothing else. On OpenShift set `virusScanner.podSecurityContext: null` (an empty `{}` changes nothing: Helm merges it into the default). See [the runbook](../../../docs/runbooks/virus-scanner.md).

**The renderer.** The chart always runs it in its own pod (`renderer`) and always needs its Secret, whatever modules are on. The production worker does not start without it while document control is on. Create the Secret of `renderer.credentialsSecretRef` with your own tooling: a user name and a password of at least 6 random characters that only the worker and the renderer hold. It reaches nothing, and only the worker reaches it. On OpenShift set `renderer.podSecurityContext: null` (an empty `{}` changes nothing: Helm merges it into the default). See [the runbook](../../../docs/runbooks/renderer.md).

**The upload limit.** The API and the worker both read `ATTACHMENT_MAX_SIZE_BYTES` (default 100 MiB; at most 2000 MiB, the largest file the scanner takes). The chart does not set it. If you set it yourself, set it on the API and the worker alike: a worker with the lower limit ends an accepted upload as `SOURCE_TOO_LARGE`.

**Files in the browser.** The app reads a drawing straight from storage over a signed link, in ranges, and uploads a file straight to storage over another. Set `objectStorage.publicOrigin` to the origin of those links, and give the bucket the CORS rule of [`infra/storage/cors.template.json`](../../storage/cors.template.json). No script applies it: the operator who installs the client's copy saves it as `cors.json`, replaces `__WEB_ORIGIN__` with the origin of that installation's web app (not of storage), and applies it (AWS: `aws s3api put-bucket-cors --bucket <bucket> --cors-configuration file://cors.json`). Without the first the browser blocks the request; without the second, or without `Content-Range` and `ETag` exposed, the sheet cannot be read; without `PUT` and `Content-Type` allowed, nothing can be uploaded.

Also apply [`infra/storage/lifecycle.json`](../../storage/lifecycle.json), which expires anything left under `pending/` after two days (AWS: `aws s3api put-bucket-lifecycle-configuration --bucket <bucket> --lifecycle-configuration file://infra/storage/lifecycle.json`). It expires noncurrent versions too, because a bucket with object lock is versioned; do not set a default retention period that covers `pending/`. These documents are AWS IAM syntax and are tested against MinIO. A provider that cannot express them cannot enforce the separation: the identities must still be distinct. The API refuses to start in the production profile on a provider it knows to be unable to (Cloudflare R2) unless `objectStorage.acceptUnrestrictedUploadIdentity` is `true`; it cannot detect a missing or wrong policy elsewhere, so check yours.

The attendance sealing key is 32 random bytes in base64 (`openssl rand -base64 32`). Create the Secret with your own secret tooling and keep a copy of the key in your secret store. `attendance.sealingKey.id` (default `v1`) names it and is stored with every sealed device secret. The API holds one key at a time, so devices enrolled under a previous key must be enrolled again; give a replacement key a new id. Without the reference the API runs and device enrolment answers 503.

The `attachmentSweeper` CronJob (ADR-0007) removes uploads that were started and never confirmed, every 30 minutes by default. Its login is a role with column-level grants on the `attachments` table and no access to anything else; the `attachments_slice2` migration grants to it and fails if the role does not exist.

Keep the migrator Secret separate from the runtime one so the API's service account, the namespace's other users and your secret-store policy can never see the schema owner's login. The API refuses to start if `DATABASE_MIGRATION_URL` reaches it, and the migration runner refuses any login other than `pm_migrator` or a pooled endpoint.

Each process removes its own passwords and keys from its logs by value (RULINGS §15). A value shorter than 6 characters cannot be removed that way, so in the production profile a password that short stops the start.

The worker also runs the hourly orphan sweep, as a dry run until `worker.orphanSweep` is `delete`. To send past events to one consumer again, create the one-off Job of `templates/republish-job.yaml`; to replay failed events or release quarantined rows, the one of `templates/dead-letters-job.yaml`. All are described in [the background processes runbook](../../../docs/runbooks/background-processes.md).

`events.verifyPublicKeys` is not a secret: the worker reads it as a plain value. To create and rotate the signing pair, follow [the background processes runbook](../../../docs/runbooks/background-processes.md).

The image's Docker `HEALTHCHECK` probes the API. Kubernetes ignores it and the chart probes the relay and the worker on their own health ports; a plain Docker host would have to override it for those two.

## Key store

The master keys live in an OpenBao store, never in the release's variables. Choose one:

- **Own component** (`keyStore.deploy.enabled: true`): one pod with its own volume. Set `keyStore.deploy.tlsSecretName`; on plain Kubernetes (not OpenShift) also `keyStore.deploy.podSecurityContext: {runAsUser: 100, runAsGroup: 1000, fsGroup: 1000}`.
- **Existing store**: set `keyStore.url`.

The three token and CA Secrets can only be made once the store is initialised, so install first, then follow [the key store runbook](../../key-store/README.md): the API pods wait for the Secrets, and report not ready while the store is sealed. `helm uninstall` keeps the store's volume claim; deleting that claim destroys the keys.

> **Before real data:** hold the key ceremony and plant the canary ([runbook section 8](../../key-store/README.md)). No command erases a person yet, and this chart has never run on a real cluster.

## Install

```sh
helm install pm ./infra/helm/pm-platform -n pm --create-namespace -f my-values.yaml
```

`my-values.yaml` must set `config.clientName` (the short name of the client, on every log line), the images, the five external services, the key store, `session.publicOrigin` and the exposure (`ingress` or `route`). The chart validates it against `values.schema.json`: an unknown key, a missing endpoint, a non-`https` issuer or an ingress without a host stops the install with a message. `helm install` without values fails by design.

What happens, in order:

1. A `pre-install` hook creates a ServiceAccount, then the migration Job. The Job runs `node migrate.mjs` as `pm_migrator`. If it fails, the release is not installed.
2. The API and web Deployments start. The API's readiness probe (`/api/ready`) stays red until PostgreSQL answers.
3. The Ingress or Route publishes the **web edge only**. The API Service is `ClusterIP` and a NetworkPolicy lets only the web pods reach it.

## Back-channel logout

The identity provider ends a session here by calling `POST /api/auth/backchannel-logout` on the API ([ADR-0011](../../../docs/decisions/0011-browser-session-model-bff.md), D6). **With the default values that call cannot arrive.** The web edge answers 404 to the path on purpose ([`infra/edge/Caddyfile`](../../edge/Caddyfile)), the API Service is `ClusterIP`, and `networkPolicy.identityProviderFrom` is empty.

- **Provider in the same cluster:** set `networkPolicy.identityProviderFrom` to its namespace or pods, and set the client's back-channel logout URL in the realm to `http://<api service>.<namespace>.svc:<api.port>/api/auth/backchannel-logout`, with "session required" on. The API Service is the one `kubectl get svc` lists with the suffix `-api`.
- **Provider outside the cluster:** it needs a private route to the API for this one path. The chart creates none. Do not open the path on the web edge or a public ingress.

Without the call, a session ended at the provider stays usable until the API next checks it with the provider: on the first request after the access token it was given has expired (the realm's access token lifespan).

## Security posture

- **OpenShift `restricted-v2`.** Every pod sets `runAsNonRoot`, `allowPrivilegeEscalation: false`, `capabilities.drop: [ALL]`, `seccompProfile: RuntimeDefault` and `readOnlyRootFilesystem: true`. No `runAsUser`, `runAsGroup` or `fsGroup` is set: OpenShift assigns a UID from the namespace range with group 0. The images carry numeric users (1000 and 10001) so plain Kubernetes can also verify `runAsNonRoot`. Writable paths are an `emptyDir` on `/tmp` only; the key store, when the chart runs it, also writes its own volume. The only Secret volumes are the key store's: its certificate, and the API's three files.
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
- The nodes need Landlock (`landlock` in `lsm=`; RHEL 9 has it from some minor releases only, so
  check the node), and the pod's seccomp profile must allow it. Without it, files are not processed:
  see "Programs that read uploaded files" in `docs/runbooks/background-processes.md`.
- DNS inside OpenShift answers on 5353 behind port 53; both are allowed by default (`networkPolicy.dnsPorts`).

## Upgrade and rollback

```sh
helm upgrade pm ./infra/helm/pm-platform -n pm -f my-values.yaml --set image.api.digest=sha256:... --set image.web.digest=sha256:...
helm rollback pm <revision> -n pm
```

- **Do not go back to a release from before the escrow copies once person keys have them** (the
  release that added `CRYPTO_ESCROW_KEY_FILE`). The older code does not remove a key's escrow copy
  or name its holder, so the database refuses its erasures and its new keys. Fix forward.
- **Do not go back past the release that put a `revision` on the submittal review chain once somebody
  has submitted on it.** That submit publishes a chain with the `revision` in it, which an older
  release cannot read, so every submittal there fails. Fix forward.
- **This chart has never run on a real cluster.** Install it on one, with the key store and the key
  guard, before the first client installation.
- Each upgrade runs the migration Job first (`pre-upgrade`). If it fails, nothing rolls out and the old version keeps serving.
- From a release without the workflow timer job: give `pm_timer` a login (run the role script again, or `ALTER ROLE pm_timer LOGIN PASSWORD ...`), create its secret and set `database.timer.secretRef.name`, or set `worker.workflowTimers: false`. Timers already overdue fire in the first runs after the upgrade, 100 a minute.
- From a release without the daily audit verification: run the role script again before the upgrade (it creates `pm_auditor`, which the migration grants to), create its secret and set `database.auditor.secretRef.name`.
- From a release without the recurring jobs: create the third storage identity and set `objectStorage.sweepCredentialsSecretRef.name` before the upgrade ([Object storage identities](#object-storage-identities)) (needed also with `worker.orphanSweep: off`: the virus rescan removes infected files with it).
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
- The API is given `VALKEY_URL` and opens no connection with it: it only refuses a `SESSION_VALKEY_URL` equal to it. The relay and worker use it.
- Only the key guard sends mail. Notifications are not sent by e-mail yet, so the `smtp` values reach no other process. The API's NetworkPolicy still allows egress to `smtp.port`.
- No ServiceMonitor, no Prometheus rules and no log shipper: the client's platform provides them.
- Disaster recovery of the external services is the client's, as ADR-0012 sets out.
