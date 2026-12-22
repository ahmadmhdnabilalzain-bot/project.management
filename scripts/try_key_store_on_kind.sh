#!/usr/bin/env bash
# Tries the chart's key store and key guard on a real, local, throwaway cluster. Run it before the
# first client installation and after changing either template. It needs docker, kind, kubectl, helm,
# openssl and python3. It installs only those two components (and their policies), with a test mail
# server: the store is initialised, unsealed and provisioned as in infra/key-store/README.md, then the
# script checks the snapshot, the test mail, the "sealed" alert and the "resolved" mail.
#
#   scripts/try_key_store_on_kind.sh          creates the cluster pm-keystore-try and deletes it
#   KEEP=1 scripts/try_key_store_on_kind.sh   leaves it for inspection
#
# It stops at the first failure and says which step failed.
set -euo pipefail

cd "$(dirname "$0")/.."
for tool in docker kind kubectl helm openssl python3; do
  command -v "$tool" >/dev/null || { echo "missing: $tool" >&2; exit 64; }
done

cluster=pm-keystore-try
release=try
store="$release-pm-platform-key-store"
mail_image='axllent/mailpit:v1.35.1@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721'
work="$(mktemp -d)"
export KUBECONFIG="$work/kubeconfig"
step='start'

finish() {
  status=$?
  if [ "$status" -ne 0 ]; then
    echo "FAILED at: $step" >&2
    kubectl get pods 2>/dev/null >&2 || true
  fi
  if [ "${KEEP:-}" = 1 ]; then
    echo "kept: cluster $cluster, KUBECONFIG=$KUBECONFIG"
  else
    kind delete cluster --name "$cluster" >/dev/null 2>&1 || true
    rm -rf "$work"
  fi
}
trap finish EXIT

say() { step="$1"; echo "== $1"; }
b() { kubectl exec -i "$store-0" -- "$@"; }
mails() { kubectl exec deploy/mail -- wget -qO- http://127.0.0.1:8025/api/v1/messages; }
# Waits up to three minutes for a mail whose subject starts with $1.
await_mail() {
  for _ in $(seq 1 36); do
    if mails | grep -qF "\"Subject\":\"$1"; then return 0; fi
    sleep 5
  done
  echo "no mail '$1'" >&2
  return 1
}

say 'build the API image and create the cluster'
docker build -f apps/api/Dockerfile --build-arg APP_COMMIT="$(git rev-parse HEAD)" -t pm-api:try .
kind create cluster --name "$cluster" --kubeconfig "$KUBECONFIG" --wait 180s
kind load docker-image pm-api:try --name "$cluster"

say 'certificates (runbook section 1)'
(
  cd "$work"
  ec=(-newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2)
  openssl req -x509 "${ec[@]}" -subj '/CN=key-store CA' -keyout ca.key -out ca.crt 2>/dev/null
  openssl req -x509 "${ec[@]}" -subj '/CN=key-store' -CA ca.crt -CAkey ca.key -keyout tls.key \
    -out tls.crt -addext "subjectAltName=DNS:$store,IP:127.0.0.1" \
    -addext 'basicConstraints=CA:FALSE' 2>/dev/null
)
kubectl create secret generic try-key-store-tls --from-file="$work/tls.crt" \
  --from-file="$work/tls.key" --from-file="$work/ca.crt"
kubectl create secret generic pm-key-store-ca --from-file="$work/ca.crt"
# Empty user and password: the test mail server asks for none.
kubectl create secret generic pm-smtp --from-literal=SMTP_USERNAME= --from-literal=SMTP_PASSWORD=

say 'test mail server'
kubectl create deployment mail --image="$mail_image"
kubectl expose deployment mail --port=1025
kubectl rollout status deployment/mail --timeout=180s
kubectl apply -f - <<'YAML'
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: try-mail
spec:
  podSelector:
    matchLabels: {app: mail}
  policyTypes: [Ingress]
  ingress:
    - ports: [{port: 1025}]
YAML

say 'install the key store and the guard from the chart'
cat > "$work/values.yaml" <<YAML
image:
  api: {repository: pm-api, tag: try}
smtp: {host: mail, port: 1025}
keyStore:
  deploy:
    enabled: true
    tlsSecretName: try-key-store-tls
    podSecurityContext: {runAsUser: 100, runAsGroup: 1000, fsGroup: 1000}
  guard:
    podSecurityContext: {fsGroup: 1000}
networkPolicy:
  egress: {allowAnyExternalEgress: true}
YAML
templates=()
for name in serviceaccount networkpolicy key-store key-guard; do
  templates+=(--show-only "templates/$name.yaml")
done
helm template "$release" infra/helm/pm-platform -f infra/helm/pm-platform/ci/ci-values.yaml \
  -f "$work/values.yaml" "${templates[@]}" | kubectl apply -f -

say 'the store starts sealed'
kubectl wait --for=jsonpath='{.status.phase}'=Running "pod/$store-0" --timeout=180s
for _ in $(seq 1 30); do
  sealed_status=0
  b bao status >/dev/null 2>&1 || sealed_status=$?
  [ "$sealed_status" -eq 2 ] && break
  sleep 2
done
[ "$sealed_status" -eq 2 ]

say 'initialise, unseal, provision (runbook sections 2 and 3)'
b bao operator init -key-shares=5 -key-threshold=3 -format=json > "$work/init.json"
field() { python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))'"$1"')' "$work/init.json"; }
unseal() {
  for index in 0 1 2; do
    b bao operator unseal "$(field "['unseal_keys_b64'][$index]")" >/dev/null
  done
}
unseal
kubectl wait --for=condition=Ready "pod/$store-0" --timeout=120s
field "['root_token']" | b bao login -no-print -
b /openbao/pm/provision.sh setup
b /openbao/pm/provision.sh token pm-backup > "$work/token"
b bao token revoke -self
kubectl create secret generic pm-key-store-backup --from-file="token=$work/token"

say 'the guard takes a snapshot'
guard="deploy/$release-pm-platform-key-guard"
kubectl rollout status "$guard" --timeout=240s
for _ in $(seq 1 36); do
  if kubectl exec "$guard" -- ls /backups | grep -q '\.snap$'; then break; fi
  sleep 5
done
kubectl exec "$guard" -- ls -l /backups
kubectl exec "$guard" -- ls /backups | grep -q '\.snap$'

say 'the test mail arrives'
kubectl exec "$guard" -- node dist/platform/key-custody/main.js test-alert
await_mail 'Test: key store alerts'

say 'a restarted store is sealed, and the share holders are told'
kubectl delete pod "$store-0"
await_mail 'Key store sealed'

say 'after unsealing they are told it is over'
kubectl wait --for=jsonpath='{.status.phase}'=Running "pod/$store-0" --timeout=180s
sleep 10
unseal
await_mail 'Resolved: Key store sealed'

echo 'PASSED: key store and key guard work on a real cluster.'
