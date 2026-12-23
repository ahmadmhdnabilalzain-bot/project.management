# Key store runbook

The key store holds the master keys of one installation: the keys that wrap person data and browser
sessions, and the signing keys. It is [OpenBao](https://openbao.org) (MPL-2.0, nothing paid), on
the client's own server. The API never sees a master key.

**Losing the store loses the data.** A database backup cannot be decrypted without it.

## Who holds what

| Item                                 | Holder                                                                               | Used for                                                        |
| ------------------------------------ | ------------------------------------------------------------------------------------ | --------------------------------------------------------------- |
| Five unseal shares, any three unseal | Five named people; at least three of the client, at most one of ours (ADR-0019 D5.2) | Every restart, restore, administrator token                     |
| Operator password (`pm-operator`)    | The client's IT, kept apart from the shares                                          | Starting an administrator token; alone it opens nothing         |
| Five escrow shares, any three open   | Custodians as ADR-0019 D5.2: at least three of the client, at most one of ours       | Only when the store and its backups are lost                    |
| `escrow.key`                         | The API's host or a Kubernetes Secret                                                | Sealing a second copy of each person data key; it opens nothing |
| Certificate authority key            | The client's IT                                                                      | Renewing the server certificate                                 |
| API tokens (two files)               | The API's host or Kubernetes Secrets                                                 | Using the keys, nothing else                                    |
| Backup token                         | The key guard                                                                        | Taking snapshots, nothing else                                  |

Never put a share, a password or a token in git, a ticket or a chat.

## Where it runs

| Setup                           | How                                                                   |
| ------------------------------- | --------------------------------------------------------------------- |
| Docker Compose on one server    | `compose.yaml` here                                                   |
| Kubernetes or OpenShift         | chart value `keyStore.deploy.enabled=true` (`infra/helm/pm-platform`) |
| The client already runs OpenBao | Provision it with `provision.sh setup`; give the API `KEY_STORE_URL`  |

Vault Transit speaks the same API, but only OpenBao 2.7 is tested.

**Before the first client installation on Kubernetes**, run `scripts/try_key_store_on_kind.sh` on a
machine with Docker: it tries the chart's store and key guard on a throwaway cluster. It has not
been run yet.

All commands are run from **your own machine or the server's shell**, never from a shell inside the
store's container, whose file system is read-only. `b` runs a command in the container, `p` does the
same where the command asks you to type something. Define them again in every new shell.

```sh
# Docker Compose
cd /path/to/the/repository/infra/key-store
export KEY_STORE_TLS_DIR=/etc/pm/key-store-tls
b() { docker compose exec -T key-store "$@"; }
p() { docker compose exec key-store "$@"; }
```

```sh
# Kubernetes or OpenShift
pod=<release>-pm-platform-key-store-0
b() { kubectl exec -i -n <namespace> "$pod" -- "$@"; }
p() { kubectl exec -it -n <namespace> "$pod" -- "$@"; }
```

An administrator token is never put in a variable or on a command line: `bao login` keeps it in the
container's memory, and later commands use it from there.

**A client installation of the application on Compose is not supported yet.** The Compose files of
this repository run the key store (`compose.yaml`) and the key guard (`guard.compose.yaml`); none
runs the API, the relay or the worker. Where a command below names `<api service>`, it stands for an
API service that this repository does not provide: run the same command in your API container, or
use the Kubernetes form.

## 1. Certificate

TLS is required. Skip this if the client's own authority issues the certificate. It must name
`key-store` (Helm: `<release>-pm-platform-key-store`), and `127.0.0.1`.

As root, on the server (for Kubernetes, on the administrator's machine):

```sh
mkdir -p /etc/pm/key-store-tls
chmod 755 /etc/pm/key-store-tls   # the store's user must be able to enter it
cd /etc/pm/key-store-tls
umask 077
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 1825 \
  -subj "/CN=key-store CA" -keyout ca.key -out ca.crt
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 397 \
  -subj "/CN=key-store" -CA ca.crt -CAkey ca.key -keyout tls.key -out tls.crt \
  -addext "subjectAltName=DNS:key-store,IP:127.0.0.1" -addext "basicConstraints=CA:FALSE"
chmod 444 ca.crt tls.crt && chown 100 tls.key && chmod 400 tls.key
```

Move `ca.key` off the server. Note the expiry date of `tls.crt`: an expired one stops the API.
Renew by replacing the files and restarting the store (then unseal).

Kubernetes: `kubectl create secret generic <name> --from-file=tls.crt --from-file=tls.key --from-file=ca.crt`.

## 2. First start

Define `b` and `p` (above). With Compose, `docker compose up -d` first. With Kubernetes, install the
chart first.

```sh
p bao operator init -key-shares=5 -key-threshold=3
```

This prints the five shares and the first administrator token **once**. Each holder writes down
their own share. Nobody keeps all of them.

Then unseal (section 3), and provision with that first token:

```sh
p bao login -no-print             # paste the first token at the hidden prompt
b /openbao/pm/provision.sh setup
read -rs OPERATOR_PASSWORD        # a new, long password for the operator login
printf %s "$OPERATOR_PASSWORD" | b /openbao/pm/provision.sh operator
unset OPERATOR_PASSWORD
umask 077
b /openbao/pm/provision.sh token pm-sessions > session-token
b /openbao/pm/provision.sh token pm-person-data > data-token
b /openbao/pm/provision.sh token pm-backup > backup-token
b bao token revoke -self
```

`setup` is safe to run again, and a release that adds a key or a policy needs it.

Give the API its two tokens as files that only its user (uid 1000) can read, and keep
`backup-token` for the backup job (section 5), readable by it alone. Then delete the originals of
the API's two. With Kubernetes, make the three Secrets the chart names, then delete the files:

```sh
kubectl create secret generic <ca secret> -n <namespace> --from-file=ca.crt
kubectl create secret generic <session token secret> -n <namespace> --from-file=token=session-token
kubectl create secret generic <data token secret> -n <namespace> --from-file=token=data-token
rm session-token data-token
```

| API variable                   | Value                    |
| ------------------------------ | ------------------------ |
| `SESSION_KEY_PROVIDER`         | `managed`                |
| `CRYPTO_KEY_PROVIDER`          | `transit`                |
| `KEY_STORE_URL`                | `https://key-store:8200` |
| `KEY_STORE_CA_FILE`            | path of `ca.crt`         |
| `SESSION_KEY_STORE_TOKEN_FILE` | path of `session-token`  |
| `DATA_KEY_STORE_TOKEN_FILE`    | path of `data-token`     |

With Compose the API's service also joins the external network `pm-key-store`. The store publishes
no port and reaches nothing.

The API renews its tokens. A token that is not renewed for 32 days expires: after a longer outage,
**issue new tokens** (an administrator token, section 4, then the three `provision.sh token` lines)
and replace the files or Secrets. Until then the API runs but reports not ready, with
`KEY_STORE_DENIED`. It reads a token file for each request, so a replaced file needs no restart.

## 3. Unsealing, after every restart

The store starts **sealed** after every restart of the server or of the store. **Treat the
application as down until three holders have entered their shares:** pages may load, but signing in
and working fail with "temporarily unavailable" or a gateway error, and `/api/ready` reports
`keyStore: down`. Nothing is lost; it recovers by itself within a minute of the third share.

With Docker Compose:

```sh
cd /path/to/the/repository/infra/key-store
export KEY_STORE_TLS_DIR=/etc/pm/key-store-tls
docker compose up -d
docker compose exec key-store bao operator unseal    # first holder types their share
docker compose exec key-store bao operator unseal    # second holder
docker compose exec key-store bao operator unseal    # third holder
docker compose exec key-store bao status             # expect: Sealed  false
```

With Kubernetes:

```sh
pod=<release>-pm-platform-key-store-0
kubectl exec -it -n <namespace> "$pod" -- bao operator unseal    # three times, one per holder
kubectl exec -it -n <namespace> "$pod" -- bao status             # expect: Sealed  false
```

The share is typed at a hidden prompt, so it stays out of the shell history. An API that starts
before the store is unsealed is not harmed.

The key guard (section 5) mails the holders while the store is sealed.

**One person may hold more than one share only if the client accepts that in writing.**

### Automatic unseal, a choice with a price

| Option                                        | After a reboot              | Who can read the keys         | Verdict                                                          |
| --------------------------------------------- | --------------------------- | ----------------------------- | ---------------------------------------------------------------- |
| Shares, by hand (default)                     | Down until three people act | Three holders together        | **Default**                                                      |
| Key file on the same server (`seal "static"`) | Starts by itself            | Anyone who copies the disk    | Only with the client's written acceptance (ADR-0019 Amendment 2) |
| Another store or a cloud KMS                  | Starts by itself            | Whoever controls that service | A second server or a paid service: not in this product           |

For the key file, generate 32 random bytes, mount the file into the store and add to
`openbao.hcl` before the first `init`:

```hcl
seal "static" {
  current_key_id = "1"
  current_key    = "file:///openbao/seal/key"
}
```

`init` then prints **recovery** shares, needed for an administrator token. They cannot unseal: if the
key file is lost, the data is lost, so back it up apart from the store's snapshots.

## 4. Administrator token

For provisioning after an upgrade, key rotation or a restore. The operator logs in and three holders
contribute:

```sh
p bao login -no-print -method=userpass username=pm-operator   # asks for the password
b bao operator generate-root -init                  # note the Nonce and the OTP
p bao operator generate-root -nonce=<nonce>         # three times, one holder each
read -r ENCODED                                     # the Encoded Token of the third run
read -r OTP                                         # the OTP of -init
printf %s "$ENCODED" | b sh -c 'bao operator generate-root -decode=- -otp="$1" | bao login -no-print -' sh "$OTP"
unset ENCODED OTP
```

The encoded token goes in on standard input, so the two halves are never together on a command
line. The OTP alone is worth nothing.

The commands that follow are now the administrator's. When done: `b bao token revoke -self`.

## 5. Backups and alerts

Two backups, **never in the same place or the same account** (ADR-0019 D5): the database's, and the
store's. Someone who gets the database backups must not get the store's with them.

The **key guard** takes the store's snapshot every day, keeps 180 days, and mails the share holders
when the store is sealed or unreachable, or the newest snapshot is older than 26 hours. It needs the
`pm-backup` token, the CA certificate and the mail relay, and nothing else.

With Docker Compose, after `provision.sh`:

```sh
cd /path/to/the/repository/infra/key-store
export KEY_STORE_TLS_DIR=/etc/pm/key-store-tls
export PM_API_IMAGE=<the API image of the installed release>
export CLIENT_NAME=<as for the API>
export KEY_BACKUP_TOKEN_FILE=/etc/pm/backup-token        # readable by uid 1000 only
export KEY_BACKUP_HOST_DIR=/var/backups/pm-key-store     # writable by uid 1000
export KEY_ALERT_RECIPIENTS=<addresses, comma-separated>
export SMTP_HOST=<relay> SMTP_FROM=<sender>              # SMTP_PORT, SMTP_SECURE, SMTP_USERNAME, SMTP_PASSWORD
docker compose -f guard.compose.yaml run --rm key-guard node dist/platform/key-custody/main.js test-alert
docker compose -f guard.compose.yaml up -d
```

With Kubernetes set `keyStore.guard.recipients` and `keyStore.guard.backupTokenSecretRef`, and make
that Secret: `kubectl create secret generic <name> -n <namespace> --from-file=token=backup-token`.
Test the mail: `kubectl exec -n <namespace> deploy/<release>-pm-platform-key-guard -- node
dist/platform/key-custody/main.js test-alert`.

**Every share holder confirms that the test mail arrived before the installation holds real data.**

**Watch the guard from outside: a step of the installation.** Nothing in the installation tells
anyone when the guard itself has stopped, and the API cannot see its volume. Put one check on the
client's own monitoring, and see it fire once before real data:

- Docker Compose, from the server's cron (which mails any output):
  `test -n "$(find <backup dir>/heartbeat -mmin -15)" || echo "PM key guard is not running"`
- Kubernetes: alert when the `key-guard` deployment has had no available replica for 15 minutes.

The guard's volume is on the same server or cluster. **Copy the snapshots off it** with the client's
own backup tool, to a place that is not the database backups'. A snapshot is encrypted; opening it
needs three unseal shares. Keep snapshots as long as the oldest database backup that must stay
readable (ADR-0019 D5.3). One by hand, after a key rotation:

```sh
umask 077
b /openbao/pm/provision.sh snapshot < backup-token > "store-$(date -u +%Y%m%dT%H%M%SZ).snap"
```

## 6. Restore: the store first, then the database

CI runs this order (`apps/api/test/key-store-recovery.integration.test.ts`).

1. Start an empty store (sections 1 and 2 up to `init`), unseal it with its **new, throwaway**
   shares, and `p bao login -no-print` with its first token.
2. Restore the snapshot. It replaces everything, including the shares:

   ```sh
   b sh -c 'cat > /tmp/restore.snap' < store-<time>.snap
   b bao operator raft snapshot restore -force /tmp/restore.snap
   ```

3. The command returns before the restore is done. **Wait until `b bao status` says
   `Sealed true`**, then restart the store (`docker compose restart`, or `kubectl delete pod`) and
   unseal it with the **original** shares. A refused share here usually means the restart came too
   early: start again from step 1.
4. Take an administrator token (section 4; the operator password is the original one). Issue new
   API and backup tokens (section 2).
5. Replace the session master key, so that no copy of it brings sessions back:
   `b /openbao/pm/provision.sh reset-session-key`. If it stops half-way, run it again.
6. **Now** restore the database (ADR-0019 D7), into an empty database.
7. **With the API still stopped, prove the keys.** Stop here if it fails: the store and the database
   do not belong together.

   ```sh
   docker compose run --rm <api service> node dist/platform/crypto/cli/key-canary.js check <tenant uuid>
   ```

   With Kubernetes use the tool pod of section 8. If the database is older than the canary
   (`CANARY_MISSING`), run `plant` and then `check`, which still opens a key under every master key
   version in use. The API makes the same check when it starts and refuses a store that fails it.

8. **This release has no command that erases a person, so there is nothing to apply again after a
   restore yet.** The release that adds erasure must add that step here, with its ledger (ADR-0019 D7
   step 5). Start the API, retire the old session data key and restart it (commands in section 7). Signing in works
   from the restart on.

Everyone signs in again. Rehearse this before going live and yearly after (D8).

## 7. Rotating master keys

The API's two commands run inside its container:

```sh
api() { docker compose exec <api service> "$@"; }                       # Docker Compose
api() { kubectl exec -n <namespace> deploy/<release>-pm-platform-api -- "$@"; }   # Kubernetes
```

Person data, with an administrator token (section 4):

```sh
b bao write -f transit/keys/pm-person-data-kek/rotate
api node dist/platform/crypto/cli/rewrap-keys.js <tenant uuid>
```

Sessions:

```sh
b bao write -f transit/keys/pm-session-kek/rotate
api node dist/modules/auth-session/cli/rotate-session-key.js <tenant uuid>
```

Then restart the API (`docker compose restart <api service>`, or
`kubectl rollout restart deploy/<release>-pm-platform-api`).

Do not trim old versions while a backup may need them (ADR-0019 D5.3). Right after a rotation,
before new person data is wrapped (rotate at a quiet hour), check that `rewrap-keys.js` finished, so
that every key has its escrow copy, and take a fresh store snapshot: an older snapshot lacks the new
version. Both commands write audit events.

## 8. Escrow and canary

The escrow set is the way back to person data when the store **and** its backups are lost. The
canary proves after any restore that the keys open the database.

**Key ceremony, once, before the API first starts.** On a machine without a network, with the
custodians present:

```sh
mkdir ceremony && chmod 700 ceremony
docker run --rm --network none --user "$(id -u)" -v "$PWD/ceremony:/out" <API image> \
  node dist/platform/crypto/cli/escrow-ceremony.js /out
```

Give each custodian one `escrow-share-<n>.txt` on their own medium, then delete the share files.
Put `escrow.key` where the API reads it, readable by uid 1000 only, and set
`CRYPTO_ESCROW_KEY_FILE`. With Kubernetes: `kubectl create secret generic <name> -n <namespace>
--from-file=escrow.key`, and set `keyStore.escrowKeySecretRef.name`. Then delete `ceremony`.

**After the first start**, and after adding the escrow key to an installation that already has data:

```sh
api node dist/platform/crypto/cli/key-canary.js plant <tenant uuid>
api node dist/platform/crypto/cli/rewrap-keys.js <tenant uuid>   # adds missing escrow copies
api node dist/platform/crypto/cli/key-canary.js check <tenant uuid>
```

Run `check` after every restore and in the yearly drill. It opens the canary and one person key
under every master key version in use (several of them, and one that fails fails the check), and
exits with 2 when one does not open. The API does the same at start-up outside `local` and `demo`: it
refuses a store that cannot open them. With a sealed or silent store, or a refused token, it starts,
reports not ready, and proves the keys at the first readiness check that reaches the store. Until
that proof has succeeded once it makes no new person key (503), because Docker Compose still sends
traffic to a container that is not ready. The message counts the keys that did not open and names
their ids. A command that refuses logs `errorReason`, one of the codes in "When something is wrong".

**The tool pod (Kubernetes).** When the API is stopped or refuses to start, run the key commands in
a pod made from its template, with the same settings and secrets:

```sh
kubectl get deploy <release>-pm-platform-api -n <namespace> -o json |
  jq '{apiVersion: "v1", kind: "Pod",
       metadata: {name: "pm-key-tool", labels: .spec.template.metadata.labels},
       spec: (.spec.template.spec | .restartPolicy = "Never"
              | .containers[0] |= (del(.livenessProbe, .startupProbe, .args)
                  | .readinessProbe = {exec: {command: ["false"]}}
                  | .command = ["node", "-e", "setInterval(() => {}, 1 << 30)"]))}' |
  kubectl apply -n <namespace> -f -
kubectl wait -n <namespace> --for=jsonpath='{.status.phase}'=Running pod/pm-key-tool
kubectl exec -n <namespace> pm-key-tool -- node dist/platform/crypto/cli/key-canary.js check <tenant uuid>
```

It is never Ready, so no request reaches it. Delete it when done:
`kubectl delete pod -n <namespace> pm-key-tool`.

**Recovery, only when the store and its snapshots are gone.** Set up a new store (sections 1 to 3),
give the API new tokens, restore the database, and leave the API stopped. Read the new store's
**Cluster ID** from `b bao status` in the store you mean to recover into. Then three custodians'
shares go in on standard input:

```sh
# Docker Compose
cat share-a share-b share-c | docker compose run --rm -T <api service> \
  node dist/platform/crypto/cli/escrow-recover.js <tenant uuid> --into-store <cluster id>
# Kubernetes, with the tool pod
cat share-a share-b share-c | kubectl exec -i -n <namespace> pm-key-tool -- \
  node dist/platform/crypto/cli/escrow-recover.js <tenant uuid> --into-store <cluster id>
```

The canary is recovered and checked first: with the wrong shares, or without a canary, nothing
changes. Without a canary the command says so; run `key-canary plant` on the new store, then recover
again. The command recovers only keys that do not open, and it moves them into the store it is
pointed at, so it asks for two things:

- Keys that the configured store cannot open move only when `--into-store` is that store's Cluster ID
  (`RECOVERY_NOT_CONFIRMED` otherwise). Take the id from the store you mean, not from the error.
- A store that already opens the canary is refused (`RECOVERY_NOT_NEEDED`) unless
  `--even-if-canary-opens` is given.

Never run it with a throwaway store against the live database: the keys would leave the store that
opens them now. Drills use a copy of the database.

**Keys left behind.** A key whose copy is missing or damaged is left, the rest are recovered, and
the command exits with 2 and logs the key ids (never whose they are). Restore those rows from another
database backup and run it again with `--even-if-canary-opens`. When no good copy exists, mark each
key lost, with the reason. The API does not start while such a key is unmarked, so run it beside the
stopped API:

```sh
# Docker Compose
docker compose run --rm <api service> \
  node dist/platform/crypto/cli/mark-key-lost.js <tenant uuid> <key uuid> "<reason, no names>"
# Kubernetes, with the tool pod
kubectl exec -n <namespace> pm-key-tool -- \
  node dist/platform/crypto/cli/mark-key-lost.js <tenant uuid> <key uuid> "<reason, no names>"
```

The command first opens the canary, and marks nothing when it does not: a wrong store opens no key,
so every key would look lost to it. It also refuses a key that opens, and a key whose master key
version this store does not have (`WRAPPING_KEY_NOT_IN_STORE`): an older snapshot opens the canary
and lacks the newer versions, so restore a newer one. Only when no newer snapshot exists, which is
also the case after a recovery, add `--no-newer-snapshot` after the reason. It writes an audit event. A
lost key stops blocking the start-up proof, which logs how many there are. Its row and wrapped bytes
stay. Reading that person's data answers `DATA_KEY_LOST`, which is not an erasure.

**A new key for the person.** While the key that is marked lost is a person's current one, nothing
new can be stored for them: every such request answers `DATA_KEY_LOST`. When you do not expect to
find a good copy soon, run the same command again with `--new-version` (or add it the first time):

```sh
docker compose run --rm <api service> \
  node dist/platform/crypto/cli/mark-key-lost.js <tenant uuid> <key uuid> "<reason, no names>" \
  --new-version
```

Before it makes the key, the command runs the proof that the API runs before any new person key
(ADR-0019 D5): the canary opens, and so does a sample key under every master key version. When it
does not, the command ends with `KEY_STORE_NOT_PROVEN`, makes no key and leaves the mark. Restore or
mark every key that the message names, then run it again.

The person gets a new current key and the command writes an audit event. The lost row stays, so what
it sealed still answers `DATA_KEY_LOST` and can still be recovered; a recovered key opens its old
values again and the new key stays current. For an earlier version no key is made: the command marks
it, if it was not marked, and logs `newVersion: false` with a warning. A key that is already marked
and is not current answers that nothing is left to mark or to replace.

A mark comes off in one of two ways, neither needing anything from a person's data. When a good copy
of the escrow column is found, recover again with `--even-if-canary-opens`. When the key opens under
the current store (its row was restored), no custodian is needed:

```sh
docker compose run --rm <api service> \
  node dist/platform/crypto/cli/unmark-key-lost.js <tenant uuid> <key uuid>
```

**Erasures.** This release has no command that erases a person, so there is nothing to apply after a
restore yet. The release that adds erasure must add the step here and the ledger it reads (ADR-0019
D7 step 5): a backup taken before an erasure still holds that person's key and escrow copy, and
recovery would wrap them again.

Then `check`, start the API, and everyone signs in again. Signing keys are not in the escrow set:
new ones are made (ADR-0019 D5.1 says what their loss costs).

**After a recovery, replace the escrow key:** shares that were brought together are no longer split.

1. Run a new ceremony (above).
2. Replace `escrow.key` where the API reads it (with Kubernetes, the Secret) and restart the API.
3. `rewrap-keys.js <tenant uuid>` writes every copy again for the new key, then `check`.
4. The custodians destroy the old shares and `share-*` files. Database backups taken before this
   still hold copies for the old key; they age out with the backups' retention.

## Another mount name

`KEY_STORE_MOUNT` (default `transit`) names the mount of the master keys; signing keys are in
`<mount>-signing`. Set the same variable for the store (`compose.yaml` passes it to
`provision.sh`, which rewrites the policies) and for the API. With another name, section 7 uses it
too.

## When something is wrong

| Sign                                                            | Cause                                                                     | Action                                                                                                                                   |
| --------------------------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `KEY_STORE_SEALED`                                              | Restarted, or sealed by hand                                              | Unseal                                                                                                                                   |
| `KEY_STORE_UNREACHABLE`                                         | Store down, network, or certificate                                       | `docker compose ps`, then the certificate's names and date                                                                               |
| `KEY_STORE_DENIED` (API runs, not ready)                        | Token expired or revoked, or policy older than the release                | Issue new tokens (section 2); run `setup`                                                                                                |
| `KEY_STORE_TIMEOUT`                                             | Store overloaded or stalled                                               | Its logs and the server's load                                                                                                           |
| Mail "Key store backup is late"                                 | Guard stopped, backup token expired, volume full                          | The guard's log: `errorCode` `KEY_STORE_HTTP_403` is the token                                                                           |
| `UNKNOWN_WRAPPING_KEY`, `UNWRAP_FAILED` from `key-canary check` | The store does not open this database, or a row is damaged                | Check the store; restore the rows, or mark them lost                                                                                     |
| `CANARY_DOES_NOT_OPEN`                                          | `mark-key-lost` is pointed at the wrong store                             | Point it at the installation's store                                                                                                     |
| `KEY_OPENS`                                                     | The key is not lost                                                       | Nothing to do                                                                                                                            |
| `KEY_DOES_NOT_OPEN`                                             | `unmark-key-lost` for a key that still does not open                      | Restore its row first                                                                                                                    |
| `WRAPPING_KEY_NOT_IN_STORE`                                     | The store is older than a master key rotation                             | Restore a newer snapshot                                                                                                                 |
| `DATA_KEY_NOT_FOUND`                                            | No key with this id is in the state the command needs                     | Check the id and the tenant                                                                                                              |
| `ESCROW_KEY_INVALID` at start                                   | `escrow.key` missing, damaged, or a private key                           | Put the ceremony's `escrow.key` back                                                                                                     |
| `KEY_CANARY_FAILED` at API start                                | The store is not the one that sealed this database, or lost a key version | Point the API at the right store, or restore it (section 6)                                                                              |
| `KEYS_LEFT_BEHIND`                                              | An escrow copy is missing or damaged                                      | Restore those rows from another database backup and recover again, or mark them lost (section 8)                                         |
| `RECOVERY_NOT_NEEDED`                                           | The store already opens this database                                     | Nothing to do; after a partial recovery add `--even-if-canary-opens`                                                                     |
| `RECOVERY_NOT_CONFIRMED`                                        | `--into-store` missing or not this store                                  | Check which store `KEY_STORE_URL` names, then pass its Cluster ID                                                                        |
| `KEY_STORE_NOT_PROVEN` (503 on new person data)                 | No proof has succeeded since the API started                              | Unseal the store or issue new tokens; the next readiness check proves it                                                                 |
| `DATA_KEY_LOST`                                                 | A key an operator marked lost                                             | Find a good copy of its row, then recover (section 8). To store new values for the person, `mark-key-lost` with `--new-version`          |
| Recovery fails on the canary alone                              | The canary's own copy is damaged                                          | As the database owner, delete the canary's rows (`key_canary`, and `person_data_key` of the reserved id), then `plant` and recover again |
| `CANARY_MISSING`                                                | Never planted, or the database is from before it                          | `key-canary plant` on a new installation only                                                                                            |
