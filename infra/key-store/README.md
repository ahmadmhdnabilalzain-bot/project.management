# Key store runbook

The key store holds the master keys of one installation: the keys that wrap person data and browser
sessions, and the signing keys. It is [OpenBao](https://openbao.org) (MPL-2.0, nothing paid), on
the client's own server. The API never sees a master key.

**Losing the store loses the data.** A database backup cannot be decrypted without it.

> **Not yet for real data.** The escrowed key set of ADR-0019 D5.2, the canary and the rotation
> audit events are not built (RULINGS section 16). Until they are, use synthetic data only.

## Who holds what

| Item | Holder | Used for |
| --- | --- | --- |
| Five unseal shares, any three unseal | Five named people; at least three of the client, at most one of ours (ADR-0019 D5.2) | Every restart, restore, administrator token |
| Operator password (`pm-operator`) | The client's IT, kept apart from the shares | Starting an administrator token; alone it opens nothing |
| Certificate authority key | The client's IT | Renewing the server certificate |
| API tokens (two files) | The API's host or Kubernetes Secrets | Using the keys, nothing else |
| Backup token | The backup job | Taking snapshots, nothing else |

Never put a share, a password or a token in git, a ticket or a chat.

## Where it runs

| Setup | How |
| --- | --- |
| Docker Compose on one server | `compose.yaml` here |
| Kubernetes or OpenShift | chart value `keyStore.deploy.enabled=true` (`infra/helm/pm-platform`) |
| The client already runs OpenBao | Provision it with `provision.sh setup`; give the API `KEY_STORE_URL` |

Vault Transit speaks the same API, but only OpenBao 2.7 is tested.

Below, `b` runs a command in the store's container and `p` does so where it prompts you. With
Compose, from this directory:

```sh
b() { docker compose exec -T -e BAO_TOKEN key-store "$@"; }
p() { docker compose exec -e BAO_TOKEN key-store "$@"; }
```

With Helm, open a shell in the store's pod instead, run the `bao` and `provision.sh` commands there
without `b` and `p`, and move files with `kubectl exec -i ... -- cat`:
`kubectl exec -it <release>-pm-platform-key-store-0 -- sh`.

## 1. Certificate

TLS is required. Skip this if the client's own authority issues the certificate. It must name
`key-store` (Helm: `<release>-pm-platform-key-store`), and `127.0.0.1`.

```sh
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

```sh
export KEY_STORE_TLS_DIR=/etc/pm/key-store-tls
docker compose up -d
b bao operator init -key-shares=5 -key-threshold=3
```

This prints the five shares and the first administrator token **once**. Each holder writes down
their own share. Nobody keeps all of them.

Then unseal (below), and provision with that first token:

```sh
read -rs BAO_TOKEN && export BAO_TOKEN
b /openbao/pm/provision.sh setup
read -rs OPERATOR_PASSWORD && printf %s "$OPERATOR_PASSWORD" |
  b /openbao/pm/provision.sh operator
umask 077
b /openbao/pm/provision.sh token pm-sessions > session-token
b /openbao/pm/provision.sh token pm-person-data > data-token
b /openbao/pm/provision.sh token pm-backup > backup-token
b bao token revoke -self && unset BAO_TOKEN OPERATOR_PASSWORD
```

`setup` is safe to run again, and a release that adds a key or a policy needs it.

Give the API its two tokens as files that only its user (uid 1000) can read, then delete the
originals. Kubernetes: one Secret each, key `token`, plus one Secret with `ca.crt`.

| API variable | Value |
| --- | --- |
| `SESSION_KEY_PROVIDER` | `managed` |
| `CRYPTO_KEY_PROVIDER` | `transit` |
| `KEY_STORE_URL` | `https://key-store:8200` |
| `KEY_STORE_CA_FILE` | path of `ca.crt` |
| `SESSION_KEY_STORE_TOKEN_FILE` | path of `session-token` |
| `DATA_KEY_STORE_TOKEN_FILE` | path of `data-token` |

With Compose the API's service also joins the external network `pm-key-store`. The store publishes
no port and reaches nothing.

The API renews its tokens. A token that is not renewed for 32 days expires: after a longer outage,
issue new ones.

## 3. Unsealing, after every restart

The store starts **sealed** and the API reports not ready (`keyStore: down`) until three holders
each enter their share, at the prompt so that it stays out of the shell history:

```sh
p bao operator unseal
```

Start order: store, unseal, then database and API. An API that starts first is not harmed; it
becomes ready by itself.

### Automatic unseal, a choice with a price

| Option | After a reboot | Who can read the keys | Verdict |
| --- | --- | --- | --- |
| Shares, by hand (default) | Down until three people act | Three holders together | **Default** |
| Key file on the same server (`seal "static"`) | Starts by itself | Anyone who copies the disk | Only if the client accepts that in writing and the disk is encrypted by something outside the server |
| Another store or a cloud KMS | Starts by itself | Whoever controls that service | A second server or a paid service: not in this product |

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

For provisioning after an upgrade, key rotation or a restore. The operator logs in, three holders
contribute:

```sh
read -rs OPERATOR_PASSWORD
export BAO_TOKEN="$(printf %s "$OPERATOR_PASSWORD" |
  b bao write -field=token auth/userpass/login/pm-operator password=-)"
b bao operator generate-root -init       # note the nonce and the one-time password
p bao operator generate-root -nonce=<nonce>   # three holders, one after the other
export BAO_TOKEN="$(b bao operator generate-root -decode=<encoded> -otp=<otp>)"
```

Revoke it when done: `b bao token revoke -self`.

## 5. Backups

Two backups, **never in the same place or the same account** (ADR-0019 D5): the database's, and the
store's. Someone who gets the database backups must not get the store's with them.

Daily, and after every key rotation:

```sh
export BAO_TOKEN="$(cat backup-token)"
b bao token renew >/dev/null
umask 077
b bao operator raft snapshot save /dev/stdout > "store-$(date -u +%Y%m%dT%H%M%SZ).snap"
```

A snapshot is encrypted; opening it needs three shares. Keep store snapshots as long as the oldest
database backup that must stay readable (ADR-0019 D5.3).

## 6. Restore: the store first, then the database

CI runs this order (`apps/api/test/key-store-recovery.integration.test.ts`).

1. Start an empty store (sections 1 and 2 up to `init`) and unseal it with its **new, throwaway**
   shares. Keep its first token.
2. Restore the snapshot with that token. It replaces everything, including the shares:

   ```sh
   b sh -c 'cat > /tmp/restore.snap' < store-<time>.snap
   b bao operator raft snapshot restore -force /tmp/restore.snap
   ```

3. The command returns before the restore is done. **Wait until `b bao status` says
   `Sealed true`**, then restart the store (`docker compose restart`, or delete the pod) and unseal
   it with the **original** shares. A refused share here usually means the restart came too early:
   start again from step 1.
4. Take an administrator token (section 4; the operator password is the original one). Issue new
   API and backup tokens (section 2).
5. Replace the session master key, so that no copy of it brings sessions back:
   `b /openbao/pm/provision.sh reset-session-key`
6. **Now** restore the database (ADR-0019 D7), into an empty database.
7. Run `keys:rotate-session`, start the API, and re-apply the erasure ledger (D7 step 5).

Everyone signs in again. Rehearse this before going live and yearly after (D8).

## 7. Rotating master keys

With an administrator token: `b bao write -f transit/keys/pm-person-data-kek/rotate`, then
`keys:rewrap <tenant>`. For sessions: rotate `pm-session-kek`, run `keys:rotate-session`, restart
the API. Do not trim old versions while a backup may need them (ADR-0019 D5.3). Take a snapshot
afterwards. These commands do not yet write an audit event of the product's own; the store logs
each request to its output.

## Another mount name

`KEY_STORE_MOUNT` (default `transit`) names the mount of the master keys; signing keys are in
`<mount>-signing`. Set the same variable for the store (`compose.yaml` passes it to
`provision.sh`, which rewrites the policies) and for the API. With another name, section 7 uses it
too.

## When something is wrong

| Sign | Cause | Action |
| --- | --- | --- |
| `KEY_STORE_SEALED` | Restarted, or sealed by hand | Unseal |
| `KEY_STORE_UNREACHABLE` | Store down, network, or certificate | `docker compose ps`, then the certificate's names and date |
| `KEY_STORE_DENIED` | Token expired or revoked, or policy older than the release | Issue new tokens; run `setup` |
| `KEY_STORE_TIMEOUT` | Store overloaded or stalled | Its logs and the server's load |
