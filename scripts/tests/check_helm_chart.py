"""Checks for the pm-platform Helm chart (infra/helm/pm-platform).

Run with `make helm-check`. The file is named `check_*` and not `test_*` on purpose:
`make governance` discovers `test_*.py` and must not need the helm binary, while
`make helm-check` discovers this file by its own pattern.

The checks render the chart with `helm template` and assert, on the rendered objects:
- every pod spec meets the OpenShift restricted-v2 security context;
- only the migration Job can reach the schema owner's database URL;
- the values schema rejects unknown keys and missing external endpoints;
- the objects pass kubeconform in strict mode (when kubeconform is installed).

helm is found through $HELM_BIN or PATH. When it is missing the checks are skipped on a
developer machine and FAIL when CI=true, so a pipeline that lost the binary goes red
instead of green. Same for kubeconform ($KUBECONFORM_BIN).
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

import yaml

REPO = Path(__file__).resolve().parents[2]
CHART = REPO / "infra" / "helm" / "pm-platform"
CI_VALUES = CHART / "ci" / "ci-values.yaml"
KUBERNETES_VERSION = "1.31.0"

KEY_STORE_VOLUMES = (
    "key-store-ca",
    "key-store-session",
    "key-store-data",
    "key-store-escrow",
)
GUARD_SECRETS = ("key-store-ca", "key-store-backup")
OWN_KEY_STORE = {"keyStore": {"deploy": {"enabled": True, "tlsSecretName": "ks-tls"}}}
IN_CI = os.environ.get("CI", "").lower() == "true"


def find_tool(env_name: str, binary: str) -> str | None:
    return os.environ.get(env_name) or shutil.which(binary)


HELM = find_tool("HELM_BIN", "helm")
KUBECONFORM = find_tool("KUBECONFORM_BIN", "kubeconform")


def require(tool: str | None, name: str) -> str:
    """Return the tool path; fail in CI, skip elsewhere, when it is missing."""
    if tool is not None:
        return tool
    message = f"{name} is not installed (set ${name.upper()}_BIN or add it to PATH)"
    if IN_CI:
        raise AssertionError(message)
    raise unittest.SkipTest(message)


def run(args: list[str], check: bool = True) -> subprocess.CompletedProcess[str]:
    result = subprocess.run(args, capture_output=True, text=True, check=False)
    if check and result.returncode != 0:
        raise AssertionError(
            f"{' '.join(args)} failed:\n{result.stdout}\n{result.stderr}"
        )
    return result


def render(
    overrides: dict | None = None,
    extra_args: list[str] | None = None,
    check: bool = True,
) -> subprocess.CompletedProcess[str]:
    """`helm template` with the CI values, optionally deep-merged with `overrides`."""
    helm = require(HELM, "helm")
    with tempfile.TemporaryDirectory() as tmp:
        args = [helm, "template", "rel", str(CHART), "-f", str(CI_VALUES)]
        if overrides:
            path = Path(tmp) / "override.yaml"
            path.write_text(yaml.safe_dump(overrides), encoding="utf-8")
            args += ["-f", str(path)]
        return run(args + (extra_args or []), check=check)


def objects(rendered: str) -> list[dict]:
    return [doc for doc in yaml.safe_load_all(rendered) if doc]


def pod_specs(objs: list[dict]) -> list[tuple[str, dict]]:
    """(label, podSpec) for every workload that creates pods."""
    found = []
    for obj in objs:
        if obj["kind"] in ("Deployment", "StatefulSet", "DaemonSet", "Job"):
            found.append(
                (
                    f"{obj['kind']}/{obj['metadata']['name']}",
                    obj["spec"]["template"]["spec"],
                )
            )
        elif obj["kind"] == "CronJob":
            found.append(
                (
                    f"CronJob/{obj['metadata']['name']}",
                    obj["spec"]["jobTemplate"]["spec"]["template"]["spec"],
                )
            )
        elif obj["kind"] == "Pod":
            found.append((f"Pod/{obj['metadata']['name']}", obj["spec"]))
    return found


class KeyStore(unittest.TestCase):
    """The key store as an own component (keyStore.deploy.enabled)."""

    def setUp(self) -> None:
        self.objs = objects(render(OWN_KEY_STORE).stdout)

    def named(self, kind: str, suffix: str) -> dict:
        (found,) = [
            o
            for o in self.objs
            if o["kind"] == kind and o["metadata"]["name"].endswith(suffix)
        ]
        return found

    def test_it_is_off_by_default(self) -> None:
        kinds = {o["kind"] for o in objects(render().stdout)}
        self.assertNotIn("StatefulSet", kinds)

    def test_pod_is_restricted_and_persistent(self) -> None:
        sts = self.named("StatefulSet", "-key-store")
        spec = sts["spec"]["template"]["spec"]
        self.assertIs(spec["securityContext"]["runAsNonRoot"], True)
        self.assertIs(spec["automountServiceAccountToken"], False)
        (container,) = spec["containers"]
        self.assertIn("@sha256:", container["image"])
        sc = container["securityContext"]
        self.assertIs(sc["readOnlyRootFilesystem"], True)
        self.assertEqual(sc["capabilities"], {"drop": ["ALL"]})
        self.assertEqual(
            [c["metadata"]["name"] for c in sts["spec"]["volumeClaimTemplates"]],
            ["data"],
        )
        # An upgrade must not restart, and so seal, the store on its own.
        self.assertEqual(sts["spec"]["updateStrategy"], {"type": "OnDelete"})

    def test_only_the_api_reaches_it_and_it_reaches_nothing(self) -> None:
        policy = self.named("NetworkPolicy", "-key-store")["spec"]
        (rule,) = policy["ingress"]
        self.assertEqual(
            [
                peer["podSelector"]["matchLabels"]["app.kubernetes.io/component"]
                for peer in rule["from"]
            ],
            ["api", "key-guard"],
        )
        self.assertNotIn("egress", policy)
        self.assertEqual(policy["policyTypes"], ["Ingress", "Egress"])
        self.assertEqual(rule["ports"], [{"port": 8200, "protocol": "TCP"}])
        self.assertEqual(
            policy["podSelector"]["matchLabels"]["app.kubernetes.io/component"],
            "key-store",
        )

    def test_the_api_may_call_it(self) -> None:
        egress = self.named("NetworkPolicy", "-api")["spec"]["egress"]
        (rule,) = [
            r
            for r in egress
            if any(
                peer.get("podSelector", {})
                .get("matchLabels", {})
                .get("app.kubernetes.io/component")
                == "key-store"
                for peer in r.get("to", [])
            )
        ]
        self.assertEqual(rule["ports"], [{"port": 8200, "protocol": "TCP"}])

    def test_the_administrator_token_stays_in_memory(self) -> None:
        spec = self.named("StatefulSet", "-key-store")["spec"]["template"]["spec"]
        (container,) = spec["containers"]
        env = {e["name"]: e.get("value") for e in container["env"]}
        (mount,) = [
            m for m in container["volumeMounts"] if m["mountPath"] == env["HOME"]
        ]
        (volume,) = [v for v in spec["volumes"] if v["name"] == mount["name"]]
        self.assertEqual(volume["emptyDir"]["medium"], "Memory")

    def test_no_probe_restarts_a_sealed_store(self) -> None:
        (container,) = self.named("StatefulSet", "-key-store")["spec"]["template"][
            "spec"
        ]["containers"]
        # Sealed means unready, never dead: liveness only asks whether the port answers.
        self.assertEqual(container["livenessProbe"]["tcpSocket"], {"port": "https"})
        self.assertNotIn("exec", container["livenessProbe"])
        self.assertNotIn("startupProbe", container)
        # An open port is not a usable store: readiness asks the store itself.
        self.assertEqual(
            container["readinessProbe"]["exec"], {"command": ["bao", "status"]}
        )
        self.assertNotIn("tcpSocket", container["readinessProbe"])

    def test_the_guard_backs_it_up_and_holds_nothing_else(self) -> None:
        (guard,) = [
            spec
            for label, spec in pod_specs(self.objs)
            if label.startswith("Deployment/") and label.endswith("-key-guard")
        ]
        env = {e["name"]: e.get("value") for e in guard["containers"][0]["env"]}
        self.assertEqual(env["KEY_STORE_URL"], "https://rel-pm-platform-key-store:8200")
        self.assertEqual(env["KEY_ALERT_RECIPIENTS"], "share-holders@example.test")
        self.assertNotIn("DATABASE_URL", env)
        mounted = {v["name"] for v in guard["volumes"]}
        self.assertEqual(
            mounted, {"backups", "tmp", "key-store-ca", "key-store-backup"}
        )
        claim = self.named("PersistentVolumeClaim", "-key-guard")
        self.assertEqual(
            claim["metadata"]["annotations"]["helm.sh/resource-policy"], "keep"
        )

    def test_the_guard_cannot_be_switched_off(self) -> None:
        result = render({"keyStore": {"guard": {"enabled": False}}}, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("keyStore.guard.enabled=false is refused", result.stderr)

    def test_the_guard_needs_someone_to_tell(self) -> None:
        result = render({"keyStore": {"guard": {"recipients": []}}}, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("share holders", result.stderr)

    def test_it_is_reachable_inside_the_cluster_only(self) -> None:
        service = self.named("Service", "-key-store")["spec"]
        self.assertEqual(service["type"], "ClusterIP")
        self.assertIs(service["publishNotReadyAddresses"], True)

    def test_a_chart_without_the_files_does_not_install(self) -> None:
        helm = require(HELM, "helm")
        with tempfile.TemporaryDirectory() as tmp:
            chart = Path(tmp) / "chart"
            shutil.copytree(CHART, chart, ignore=shutil.ignore_patterns("files"))
            overrides = Path(tmp) / "own.yaml"
            overrides.write_text(yaml.safe_dump(OWN_KEY_STORE), encoding="utf-8")
            args = [helm, "template", "rel", str(chart)]
            args += ["-f", str(CI_VALUES), "-f", str(overrides)]
            result = run(args, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("is missing or empty", result.stderr)

    def test_it_ships_the_files_of_the_runbook(self) -> None:
        data = self.named("ConfigMap", "-key-store")["data"]
        source = REPO / "infra" / "key-store"
        for name in ("openbao.hcl", "provision.sh"):
            self.assertEqual(data[name].strip(), (source / name).read_text().strip())
        for policy in (source / "policies").glob("*.hcl"):
            self.assertEqual(data[policy.name].strip(), policy.read_text().strip())

    def test_the_api_uses_the_own_store(self) -> None:
        (api,) = [
            spec
            for label, spec in pod_specs(self.objs)
            if label.startswith("Deployment/") and label.endswith("-api")
        ]
        env = {e["name"]: e.get("value") for e in api["containers"][0]["env"]}
        self.assertEqual(env["KEY_STORE_URL"], "https://rel-pm-platform-key-store:8200")
        self.assertEqual(env["CRYPTO_KEY_PROVIDER"], "transit")
        self.assertEqual(env["SESSION_KEY_PROVIDER"], "managed")

    def test_an_external_store_needs_an_address(self) -> None:
        result = render({"keyStore": {"url": ""}}, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("keyStore.url", result.stderr)


class ValuesFile(unittest.TestCase):
    """No helm needed."""

    def test_values_holds_no_secret_value(self) -> None:
        text = (CHART / "values.yaml").read_text(encoding="utf-8")
        # A URL with embedded credentials, or a private-key block, would be a secret value.
        self.assertIsNone(re.search(r"://[^/\s:@]+:[^@\s]+@", text))
        self.assertNotIn("PRIVATE KEY", text)

    def test_every_default_key_is_in_the_schema(self) -> None:
        import json

        schema = json.loads((CHART / "values.schema.json").read_text(encoding="utf-8"))
        self.assertIs(schema.get("additionalProperties"), False)
        values = yaml.safe_load((CHART / "values.yaml").read_text(encoding="utf-8"))
        self.assertTrue(
            set(values) <= set(schema["properties"]),
            set(values) - set(schema["properties"]),
        )


class Schema(unittest.TestCase):
    def test_default_values_are_rejected(self) -> None:
        """The external endpoints have no defaults, so an install without them fails closed."""
        helm = require(HELM, "helm")
        result = run([helm, "template", "rel", str(CHART)], check=False)
        self.assertNotEqual(result.returncode, 0)
        for required in (
            "database.app.secretRef.name",
            "oidc.issuerUrl",
            "objectStorage.bucket",
        ):
            # helm's schema errors name the path as `a.b.c` in some releases and as the
            # JSON pointer `/a/b/c` in others (3.22 prints the pointer). Accept either.
            self.assertTrue(
                required in result.stderr
                or "/" + required.replace(".", "/") in result.stderr,
                f"{required} not named in:\n{result.stderr}",
            )

    def test_unknown_key_is_rejected(self) -> None:
        result = render({"surprise": True}, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("surprise", result.stderr)

    def test_unknown_nested_key_is_rejected(self) -> None:
        result = render(
            {"api": {"extraEnv": [{"name": "X", "value": "y"}]}}, check=False
        )
        self.assertNotEqual(result.returncode, 0)

    def test_each_required_external_endpoint_is_enforced(self) -> None:
        for path in (
            ("database", "app", "secretRef", "name"),
            ("database", "migrator", "secretRef", "name"),
            ("database", "relay", "secretRef", "name"),
            ("events", "signingKey", "secretRef", "name"),
            ("events", "verifyPublicKeys"),
            ("objectStorage", "bucket"),
            ("objectStorage", "credentialsSecretRef", "name"),
            ("objectStorage", "uploadCredentialsSecretRef", "name"),
            ("oidc", "issuerUrl"),
            ("oidc", "clientId"),
            ("oidc", "clientSecretRef", "name"),
            ("valkey", "urlSecretRef", "name"),
            ("smtp", "host"),
            ("smtp", "authSecretRef", "name"),
            ("image", "api", "repository"),
            ("image", "web", "repository"),
        ):
            with self.subTest(path=".".join(path)):
                overrides: dict = {}
                node = overrides
                for part in path[:-1]:
                    node = node.setdefault(part, {})
                node[path[-1]] = ""
                result = render(overrides, check=False)
                self.assertNotEqual(
                    result.returncode, 0, f"{'.'.join(path)} empty must fail"
                )

    def test_plain_http_oidc_issuer_is_rejected(self) -> None:
        result = render(
            {"oidc": {"issuerUrl": "http://id.example.test/realms/pm"}}, check=False
        )
        self.assertNotEqual(result.returncode, 0)

    def test_a_client_name_is_required_and_is_a_slug(self) -> None:
        for bad in ("", "Acme Building"):
            with self.subTest(client=bad):
                result = render({"config": {"clientName": bad}}, check=False)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("clientName", result.stderr)

    def test_ingress_needs_a_host(self) -> None:
        result = render({"ingress": {"enabled": True, "host": ""}}, check=False)
        self.assertNotEqual(result.returncode, 0)

    def test_ingress_and_route_are_exclusive(self) -> None:
        result = render(
            {"ingress": {"enabled": True}, "route": {"enabled": True}}, check=False
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("alternatives", result.stderr)


class AttendanceSealingKey(unittest.TestCase):
    """The key that seals device secrets: referenced from a Secret, given to the API only."""

    KEY = "ATTENDANCE_DEVICE_SECRET_SEALING_KEY"
    KEY_ID = "ATTENDANCE_DEVICE_SECRET_SEALING_KEY_ID"
    REFERENCE = {"attendance": {"sealingKey": {"secretRef": {"name": "pm-attendance"}}}}

    def api_env(self, rendered: str) -> dict[str, dict]:
        for label, spec in pod_specs(objects(rendered)):
            if label.startswith("Deployment/") and label.endswith("-api"):
                return {entry["name"]: entry for entry in spec["containers"][0]["env"]}
        raise AssertionError("no API deployment")

    def test_not_configured_by_default(self) -> None:
        env = self.api_env(render({"attendance": {"sealingKey": {"secretRef": {"name": ""}}}}).stdout)
        self.assertNotIn(self.KEY, env)
        self.assertNotIn(self.KEY_ID, env)

    def test_renders_when_the_attendance_block_is_absent(self) -> None:
        # What `helm upgrade --reuse-values` gives for a release older than the block.
        for path in ("attendance", "attendance.sealingKey"):
            with self.subTest(removed=path):
                result = render(extra_args=["--set", f"{path}=null"])
                self.assertNotIn(self.KEY, self.api_env(result.stdout))

    def test_the_api_reads_the_key_from_the_secret(self) -> None:
        env = self.api_env(render(self.REFERENCE).stdout)
        self.assertNotIn("value", env[self.KEY])
        self.assertEqual(
            env[self.KEY]["valueFrom"]["secretKeyRef"], {"name": "pm-attendance", "key": self.KEY}
        )
        self.assertEqual(env[self.KEY_ID]["value"], "v1")

    def test_secret_key_name_and_key_id_follow_the_values(self) -> None:
        overrides = {
            "attendance": {"sealingKey": {"id": "2027-01", "secretRef": {"name": "pm-attendance", "key": "seal"}}}
        }
        env = self.api_env(render(overrides).stdout)
        self.assertEqual(env[self.KEY]["valueFrom"]["secretKeyRef"]["key"], "seal")
        self.assertEqual(env[self.KEY_ID]["value"], "2027-01")

    def test_no_other_workload_gets_the_key(self) -> None:
        for label, spec in pod_specs(objects(render(self.REFERENCE).stdout)):
            if not label.endswith("-api"):
                with self.subTest(workload=label):
                    self.assertNotIn(self.KEY, yaml.safe_dump(spec))
                    self.assertNotIn("pm-attendance", yaml.safe_dump(spec))

    def test_a_literal_key_or_a_bad_id_is_rejected(self) -> None:
        for sealing_key in (
            {"value": "not-a-reference"},
            {"id": "has space"},
            {"id": ""},
            {"id": "x" * 33},
        ):
            with self.subTest(sealing_key=sealing_key):
                result = render({"attendance": {"sealingKey": sealing_key}}, check=False)
                self.assertNotEqual(result.returncode, 0)


class EventProcesses(unittest.TestCase):
    """The relay and the worker: each gets its own login and keys, and nothing else."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.objs = objects(render().stdout)

    def container(self, component: str) -> dict:
        for label, spec in pod_specs(self.objs):
            if label.startswith("Deployment/") and label.endswith(f"-{component}"):
                return spec["containers"][0]
        raise AssertionError(f"no {component} deployment")

    def env_names(self, component: str) -> set[str]:
        return {entry["name"] for entry in self.container(component)["env"]}

    def test_each_runs_its_own_entrypoint_with_telemetry(self) -> None:
        for component in ("relay", "worker"):
            with self.subTest(component=component):
                self.assertEqual(
                    self.container(component)["command"],
                    [
                        "node",
                        "--import",
                        f"./dist/platform/telemetry/register-{component}.js",
                        f"dist/{component}.js",
                    ],
                )

    def test_each_is_told_the_client_and_neither_the_release(self) -> None:
        for component in ("relay", "worker"):
            with self.subTest(component=component):
                env = {e["name"]: e for e in self.container(component)["env"]}
                self.assertEqual(env["CLIENT_NAME"]["value"], "ci-client")
                self.assertNotIn("APP_VERSION", env)
                self.assertNotIn("APP_COMMIT", env)

    def test_the_relay_login_and_the_signing_key_go_to_the_relay_only(self) -> None:
        for label, spec in pod_specs(self.objs):
            text = yaml.safe_dump(spec)
            with self.subTest(workload=label):
                for name in ("pm-db-relay", "pm-event-signing"):
                    self.assertEqual(name in text, label.endswith("-relay"), name)

    def test_the_relay_has_no_application_login(self) -> None:
        self.assertNotIn("DATABASE_URL", self.env_names("relay"))
        self.assertNotIn("EVENTS_VERIFY_PUBLIC_KEYS", self.env_names("relay"))

    def test_the_worker_gets_the_app_login_and_public_keys(self) -> None:
        env = self.env_names("worker")
        self.assertIn("DATABASE_URL", env)
        self.assertIn("EVENTS_VERIFY_PUBLIC_KEYS", env)
        self.assertNotIn("EVENTS_SIGNING_PRIVATE_KEY", env)

    def test_neither_accepts_connections(self) -> None:
        policies = policies_by_role(self.objs)
        outside = {("TCP", 5432), ("TCP", 6379)}
        # The worker's orphan sweep reaches the object store as well.
        for component, ports in (("relay", outside), ("worker", outside | {("TCP", 443)})):
            with self.subTest(policy=component):
                self.assertNotIn("ingress", policies[component]["spec"])
                (rule,) = external_rules(policies[component])
                self.assertEqual(egress_ports(rule), ports)

    def test_the_old_relay_stops_before_the_new_one_starts(self) -> None:
        strategies = {
            obj["metadata"]["name"].rsplit("-", 1)[-1]: obj["spec"]["strategy"]["type"]
            for obj in self.objs
            if obj["kind"] == "Deployment"
        }
        self.assertEqual(strategies["relay"], "Recreate")
        self.assertEqual(strategies["worker"], "RollingUpdate")

    def test_the_grace_period_outlasts_the_shutdown_timeout(self) -> None:
        for label, spec in pod_specs(self.objs):
            if label.endswith(("-relay", "-worker")):
                self.assertGreater(spec["terminationGracePeriodSeconds"], 25, label)


class WorkerStorage(unittest.TestCase):
    """The worker's recurring jobs: its own storage identity, and the sweep's switch."""

    def worker(self, *args: str) -> tuple[dict[str, dict], list[dict]]:
        documents = objects(render(extra_args=list(args)).stdout)
        deployment = next(
            d for d in documents if d["kind"] == "Deployment" and d["metadata"]["name"].endswith("-worker")
        )
        container = deployment["spec"]["template"]["spec"]["containers"][0]
        return {e["name"]: e for e in container["env"]}, documents

    def egress_ports(self, documents: list[dict]) -> set[int]:
        policy = next(
            d
            for d in documents
            if d["kind"] == "NetworkPolicy" and d["metadata"]["name"].endswith("-worker")
        )
        return {p["port"] for rule in policy["spec"]["egress"] for p in rule["ports"]}

    def test_only_counts_by_default_with_the_sweep_identity(self) -> None:
        env, documents = self.worker()
        self.assertEqual(env["ATTACHMENT_ORPHAN_SWEEP"]["value"], "dry-run")
        for name in ("S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"):
            self.assertEqual(env[name]["valueFrom"]["secretKeyRef"]["name"], "pm-s3-sweep")
        self.assertNotIn("S3_UPLOAD_ACCESS_KEY_ID", env)
        self.assertIn(443, self.egress_ports(documents))

    def test_no_other_workload_gets_the_sweep_identity(self) -> None:
        holders = sorted(
            (d["kind"], d["metadata"]["name"].rsplit("-", 1)[-1])
            for d in objects(render().stdout)
            if d["kind"] in ("Deployment", "Job", "CronJob") and "pm-s3-sweep" in str(d)
        )
        # The worker's orphan sweep, and the sweeper's for the files of shared records.
        self.assertEqual(holders, [("CronJob", "sweeper"), ("Deployment", "worker")])

    def test_off_keeps_the_identity_that_removes_infected_files(self) -> None:
        env, documents = self.worker("--set", "worker.orphanSweep=off")
        for name in ("S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"):
            self.assertEqual(env[name]["valueFrom"]["secretKeyRef"]["name"], "pm-s3-sweep")
        self.assertIn(443, self.egress_ports(documents))
        unset = ["worker.orphanSweep=off", "objectStorage.sweepCredentialsSecretRef=null"]
        args = [part for value in unset for part in ("--set", value)]
        self.assertNotEqual(render(extra_args=args, check=False).returncode, 0)

    def test_an_unknown_mode_and_a_missing_identity_are_rejected(self) -> None:
        for override in (
            "worker.orphanSweep=yes",
            "objectStorage.sweepCredentialsSecretRef.name=",
            "objectStorage.sweepCredentialsSecretRef=null",
        ):
            with self.subTest(override):
                self.assertNotEqual(render(extra_args=["--set", override], check=False).returncode, 0)


class VirusScanner(unittest.TestCase):
    """ClamAV as its own workload (L-064, RULINGS section 15)."""

    def setUp(self) -> None:
        self.objs = objects(render().stdout)

    def named(self, kind: str, suffix: str) -> dict:
        (found,) = [
            o
            for o in self.objs
            if o["kind"] == kind and o["metadata"]["name"].endswith(suffix)
        ]
        return found

    def test_without_network_policies_the_operator_has_to_say_so(self) -> None:
        refused = render({"networkPolicy": {"enabled": False}}, check=False)
        self.assertNotEqual(refused.returncode, 0)
        self.assertIn("anyone in the cluster can reach clamd", refused.stderr)

    def test_it_holds_no_login_and_no_secret(self) -> None:
        spec = self.named("Deployment", "-virus-scanner")["spec"]["template"]["spec"]
        for container in spec["containers"] + spec["initContainers"]:
            self.assertNotIn("env", container)
            self.assertNotIn("envFrom", container)
        self.assertNotIn("secret", yaml.safe_dump(spec).lower())

    def test_it_runs_the_pinned_official_image_with_a_hard_memory_limit(self) -> None:
        spec = self.named("Deployment", "-virus-scanner")["spec"]["template"]["spec"]
        clamd = spec["containers"][0]
        for container in spec["containers"] + spec["initContainers"]:
            self.assertRegex(container["image"], r"^clamav/clamav:1\.4\.\d+@sha256:[0-9a-f]{64}$")
        self.assertEqual(clamd["resources"]["limits"]["memory"], "2560Mi")

    def test_only_the_api_and_the_worker_reach_it(self) -> None:
        policy = self.named("NetworkPolicy", "-virus-scanner")["spec"]
        (rule,) = policy["ingress"]
        self.assertEqual(
            [p["podSelector"]["matchLabels"]["app.kubernetes.io/component"] for p in rule["from"]],
            ["api", "worker"],
        )
        self.assertEqual([p["port"] for p in rule["ports"]], [3310])

    def test_it_reaches_names_and_the_signature_source_only(self) -> None:
        dns, source = self.named("NetworkPolicy", "-virus-scanner")["spec"]["egress"]
        self.assertEqual({p["port"] for p in dns["ports"]}, {53, 5353})
        self.assertEqual([p["port"] for p in source["ports"]], [443])
        (peer,) = source["to"]
        self.assertEqual(peer["ipBlock"]["cidr"], "0.0.0.0/0")
        for private in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"):
            self.assertIn(private, peer["ipBlock"]["except"])

    def test_the_source_can_be_narrowed(self) -> None:
        narrowed = objects(
            render({"virusScanner": {"signatureSourceCidrs": ["203.0.113.0/24"]}}).stdout
        )
        (policy,) = [
            o
            for o in narrowed
            if o["kind"] == "NetworkPolicy" and o["metadata"]["name"].endswith("-virus-scanner")
        ]
        self.assertEqual(
            policy["spec"]["egress"][1]["to"], [{"ipBlock": {"cidr": "203.0.113.0/24"}}]
        )

    def test_the_api_and_the_worker_are_told_to_use_it(self) -> None:
        service = self.named("Service", "-virus-scanner")["metadata"]["name"]
        for suffix in ("-api", "-worker"):
            container = self.named("Deployment", suffix)["spec"]["template"]["spec"]["containers"][0]
            env = {e["name"]: e.get("value") for e in container["env"]}
            self.assertEqual(env["ATTACHMENT_SCANNER"], "clamav", suffix)
            self.assertEqual(env["CLAMAV_HOST"], service, suffix)

    def test_its_limits_match_what_the_api_accepts(self) -> None:
        conf = self.named("ConfigMap", "-virus-scanner")["data"]["clamd.conf"]
        settings = dict(
            line.split(None, 1) for line in conf.splitlines() if line and not line.startswith("#")
        )
        code = (REPO / "apps/api/src/config/scanner-config.ts").read_text(encoding="utf-8")
        (limit,) = re.findall(r"CLAMAV_MAX_SCAN_BYTES = ([0-9_]+);", code)
        for key in ("StreamMaxLength", "MaxFileSize", "MaxScanSize"):
            self.assertEqual(int(settings[key].rstrip("M")) * 1024 * 1024, int(limit), key)
        # Without these, what was not read is answered with OK.
        for key in (
            "AlertExceedsMax",
            "AlertEncrypted",
            "AlertEncryptedArchive",
            "AlertEncryptedDoc",
        ):
            self.assertEqual(settings[key], "yes", key)


class Renderer(unittest.TestCase):
    """The render instance (ADR-0017 D1): the chart runs what the tests start."""

    def setUp(self) -> None:
        self.objs = objects(render().stdout)
        compose = (REPO / "infra/renderer/compose.yaml").read_text(encoding="utf-8")
        self.compose = yaml.safe_load(compose)["services"]["renderer"]

    def named(self, kind: str, suffix: str) -> dict:
        return VirusScanner.named(self, kind, suffix)

    def spec(self) -> dict:
        return self.named("Deployment", "-renderer")["spec"]["template"]["spec"]

    def test_it_runs_the_image_and_the_flags_of_the_compose_file(self) -> None:
        (container,) = self.spec()["containers"]
        self.assertEqual(container["image"], self.compose["image"])
        flags = {e["name"]: e.get("value") for e in container["env"]}
        self.assertEqual(set(flags), set(self.compose["environment"]))
        for name, value in self.compose["environment"].items():
            if "BASIC_AUTH_USERNAME" in name or "BASIC_AUTH_PASSWORD" in name:
                self.assertIsNone(flags[name], name)
            else:
                self.assertEqual(flags[name], value, name)

    def test_the_image_has_no_font_of_its_own_and_no_writable_root(self) -> None:
        (container,) = self.spec()["containers"]
        hidden = {
            mount["mountPath"]
            for mount in container["volumeMounts"]
            if mount["name"] == "no-fonts" and mount["readOnly"]
        }
        wanted = {line.split(":")[0] for line in self.compose["tmpfs"] if "/fonts" in line}
        self.assertEqual(hidden, wanted)
        self.assertTrue(container["securityContext"]["readOnlyRootFilesystem"])

    def test_only_the_worker_reaches_it_and_it_reaches_nothing(self) -> None:
        policy = self.named("NetworkPolicy", "-renderer")["spec"]
        (rule,) = policy["ingress"]
        self.assertEqual(
            [p["podSelector"]["matchLabels"]["app.kubernetes.io/component"] for p in rule["from"]],
            ["worker"],
        )
        self.assertEqual(policy["egress"], [])
        self.assertIn("Egress", policy["policyTypes"])

    def test_the_worker_is_told_where_it_is_and_nothing_else_holds_its_login(self) -> None:
        service = self.named("Service", "-renderer")["metadata"]["name"]
        container = self.named("Deployment", "-worker")["spec"]["template"]["spec"]["containers"][0]
        env = {e["name"]: e for e in container["env"]}
        self.assertEqual(env["RENDERER_URL"]["value"], f"http://{service}:3000")
        for name in ("RENDERER_USERNAME", "RENDERER_PASSWORD"):
            self.assertEqual(env[name]["valueFrom"]["secretKeyRef"]["name"], "pm-renderer")
        holders = sorted(
            o["metadata"]["name"].rsplit("-", 1)[-1]
            for o in self.objs
            if o["kind"] in ("Deployment", "Job", "CronJob") and "pm-renderer" in str(o)
        )
        self.assertEqual(holders, ["renderer", "worker"])

    def test_a_missing_login_is_rejected(self) -> None:
        result = render(extra_args=["--set", "renderer.credentialsSecretRef.name="], check=False)
        self.assertNotEqual(result.returncode, 0)


class AssignedUsers(unittest.TestCase):
    """OpenShift assigns the user: `null` takes a fixed one away, which `{}` does not."""

    def users(self, values: dict, suffix: str) -> set[str]:
        (found,) = [
            o
            for o in objects(render(values).stdout)
            if o["kind"] == "Deployment" and o["metadata"]["name"].endswith(suffix)
        ]
        context = found["spec"]["template"]["spec"]["securityContext"]
        return {"runAsUser", "runAsGroup", "fsGroup"} & set(context)

    def test_null_leaves_the_user_to_the_platform(self) -> None:
        for value, suffix in (("renderer", "-renderer"), ("virusScanner", "-virus-scanner")):
            with self.subTest(value):
                self.assertEqual(self.users({value: {"podSecurityContext": None}}, suffix), set())
                self.assertIn("runAsUser", self.users({value: {"podSecurityContext": {}}}, suffix))


class WorkerDocumentStorage(unittest.TestCase):
    """The document jobs: a storage identity that reads stored files and writes copies."""

    KEYS = ("S3_DOCUMENT_ACCESS_KEY_ID", "S3_DOCUMENT_SECRET_ACCESS_KEY")

    def test_the_worker_holds_it_whatever_the_sweep_does(self) -> None:
        for args in ((), ("--set", "worker.orphanSweep=off")):
            with self.subTest(args):
                env, documents = WorkerStorage.worker(self, *args)
                for name in self.KEYS:
                    self.assertEqual(env[name]["valueFrom"]["secretKeyRef"]["name"], "pm-s3-documents")
                self.assertEqual(env["S3_BUCKET"]["value"], "pm-ci")
                self.assertIn(443, WorkerStorage.egress_ports(self, documents))

    def test_no_other_workload_gets_it(self) -> None:
        holders = [
            d["metadata"]["name"]
            for d in objects(render().stdout)
            if d["kind"] in ("Deployment", "Job", "CronJob") and "pm-s3-documents" in str(d)
        ]
        self.assertEqual(len(holders), 1, holders)

    def test_a_missing_identity_is_rejected(self) -> None:
        for override in (
            "objectStorage.documentCredentialsSecretRef.name=",
            "objectStorage.documentCredentialsSecretRef=null",
        ):
            with self.subTest(override):
                self.assertNotEqual(render(extra_args=["--set", override], check=False).returncode, 0)

    def test_the_worker_has_room_for_a_file_and_its_copy(self) -> None:
        worker = next(
            d
            for d in objects(render().stdout)
            if d["kind"] == "Deployment" and d["metadata"]["name"].endswith("-worker")
        )
        spec = worker["spec"]["template"]["spec"]
        self.assertEqual(spec["volumes"][0]["emptyDir"]["sizeLimit"], "512Mi")
        self.assertEqual(spec["containers"][0]["resources"]["limits"]["memory"], "1280Mi")


class WorkerTimers(unittest.TestCase):
    """The workflow timer job: its own database login, in the worker and nowhere else."""

    def worker_env(self, *args: str) -> dict[str, dict]:
        for label, spec in pod_specs(objects(render(extra_args=list(args)).stdout)):
            if label.startswith("Deployment/") and label.endswith("-worker"):
                return {e["name"]: e for e in spec["containers"][0]["env"]}
        raise AssertionError("no worker deployment")

    def test_on_by_default_with_the_timer_login(self) -> None:
        env = self.worker_env()
        self.assertEqual(env["WORKFLOW_TIMERS"]["value"], "on")
        self.assertEqual(
            env["WORKFLOW_TIMER_DATABASE_URL"]["valueFrom"]["secretKeyRef"],
            {"name": "pm-db-timer", "key": "WORKFLOW_TIMER_DATABASE_URL"},
        )

    def test_the_restore_instant_reaches_the_worker_only_when_set(self) -> None:
        name = "WORKFLOW_DEEMED_WITHHOLD_BEFORE"
        self.assertNotIn(name, self.worker_env())
        instant = "2027-03-01T08:30:00+04:00"
        env = self.worker_env("--set-string", f"worker.deemedWithholdBefore={instant}")
        self.assertEqual(env[name]["value"], instant)

    def test_a_restore_instant_without_offset_is_rejected(self) -> None:
        for value in ("2027-03-01T08:30:00", "2027-03-01", "now"):
            with self.subTest(value):
                override = ["--set-string", f"worker.deemedWithholdBefore={value}"]
                self.assertNotEqual(render(extra_args=override, check=False).returncode, 0)

    def test_no_other_workload_gets_the_timer_login(self) -> None:
        for label, spec in pod_specs(objects(render().stdout)):
            text = yaml.safe_dump(spec)
            with self.subTest(workload=label):
                holds = "pm-db-timer" in text or "WORKFLOW_TIMER_DATABASE_URL" in text
                self.assertEqual(holds, label.endswith("-worker"))

    def test_off_gives_the_worker_no_timer_login_and_needs_none(self) -> None:
        env = self.worker_env(
            "--set", "worker.workflowTimers=false", "--set", "database.timer.secretRef.name="
        )
        self.assertEqual(env["WORKFLOW_TIMERS"]["value"], "off")
        self.assertNotIn("WORKFLOW_TIMER_DATABASE_URL", env)

    def test_a_missing_login_is_rejected_while_the_timers_are_on(self) -> None:
        for override in ("database.timer.secretRef.name=", "database.timer=null"):
            with self.subTest(override):
                self.assertNotEqual(render(extra_args=["--set", override], check=False).returncode, 0)


class AuditVerification(unittest.TestCase):
    """The daily audit verification: its own login, and a locked bucket only when one is named."""

    ANCHORS = (
        "--set", "objectStorage.auditAnchorBucket=pm-anchors",
        "--set", "objectStorage.auditAnchorCredentialsSecretRef.name=pm-s3-anchors",
    )
    KEYS = (
        "AUDIT_ANCHOR_S3_BUCKET",
        "AUDIT_ANCHOR_S3_ACCESS_KEY_ID",
        "AUDIT_ANCHOR_S3_SECRET_ACCESS_KEY",
    )

    def test_only_the_worker_gets_the_audit_login(self) -> None:
        for label, spec in pod_specs(objects(render().stdout)):
            with self.subTest(workload=label):
                holds = "AUDIT_VERIFY_DATABASE_URL" in yaml.safe_dump(spec)
                self.assertEqual(holds, label.endswith("-worker"))

    def test_without_a_bucket_nothing_of_the_anchors_is_set(self) -> None:
        env = WorkerTimers.worker_env(self)
        self.assertEqual([name for name in env if name in self.KEYS], [])

    def test_a_bucket_brings_its_identity_to_the_worker_alone(self) -> None:
        env = WorkerTimers.worker_env(self, *self.ANCHORS)
        self.assertEqual([name for name in self.KEYS if name in env], list(self.KEYS))
        for label, spec in pod_specs(objects(render(extra_args=list(self.ANCHORS)).stdout)):
            with self.subTest(workload=label):
                holds = "pm-s3-anchors" in yaml.safe_dump(spec)
                self.assertEqual(holds, label.endswith("-worker"))

    def test_the_anchors_do_not_depend_on_the_sweep(self) -> None:
        env = WorkerTimers.worker_env(self, *self.ANCHORS, "--set", "worker.orphanSweep=off")
        self.assertEqual([name for name in self.KEYS if name in env], list(self.KEYS))
        self.assertEqual(env["AUDIT_ANCHOR_S3_BUCKET"]["value"], "pm-anchors")
        self.assertIn("S3_REGION", env)
        # The virus rescan needs the file bucket whatever the sweep does.
        self.assertNotIn(env["S3_BUCKET"]["value"], ("", "pm-anchors"))

    def test_the_file_bucket_cannot_hold_the_anchors(self) -> None:
        files = WorkerTimers.worker_env(self)["S3_BUCKET"]["value"]
        same = [*self.ANCHORS, "--set", f"objectStorage.auditAnchorBucket={files}"]
        result = render(extra_args=same, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("must not be the file bucket", result.stderr)

    def test_a_missing_login_or_identity_is_rejected(self) -> None:
        for override in (
            ["--set", "database.auditor.secretRef.name="],
            ["--set", "database.auditor=null"],
            ["--set", "objectStorage.auditAnchorBucket=pm-anchors"],
        ):
            with self.subTest(override):
                self.assertNotEqual(render(extra_args=override, check=False).returncode, 0)

    def test_the_file_bucket_is_refused_for_the_anchors(self) -> None:
        shared = [*self.ANCHORS, "--set", "objectStorage.bucket=pm-anchors"]
        result = render(extra_args=shared, check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("must not be the file bucket", result.stderr)


class RepublishJob(unittest.TestCase):
    """The republish command: never part of a release, and bounded when an operator asks."""

    SHOW = ("--show-only", "templates/republish-job.yaml")
    ASK = ("--set", "republish.consumer=notifications.plan", "--set", "republish.since=2027-01-01T00:00:00Z")

    def job(self, *args: str) -> dict:
        rendered = objects(render(extra_args=[*self.ASK, *args, *self.SHOW]).stdout)
        return next(d for d in rendered if d["kind"] == "Job")

    def test_is_not_part_of_a_release(self) -> None:
        self.assertEqual([d for d in objects(render().stdout) if d["metadata"].get("generateName")], [])

    def test_is_a_dry_run_unless_execute_is_set(self) -> None:
        container = self.job()["spec"]["template"]["spec"]["containers"][0]
        self.assertEqual(container["command"], ["node", "dist/processes/republish.js"])
        self.assertEqual(
            container["args"],
            ["--consumer=notifications.plan", "--since=2027-01-01T00:00:00Z"],
        )

    def test_executes_only_with_a_reason(self) -> None:
        execute = ("--set", "republish.execute=true")
        self.assertNotEqual(render(extra_args=[*self.ASK, *execute], check=False).returncode, 0)
        job = self.job(*execute, "--set", "republish.reason=consumer-added")
        args = job["spec"]["template"]["spec"]["containers"][0]["args"]
        self.assertEqual(args[-2:], ["--execute", "--reason=consumer-added"])

    def test_may_reach_the_database_and_valkey_only(self) -> None:
        policy = next(
            d
            for d in objects(render().stdout)
            if d["kind"] == "NetworkPolicy" and d["metadata"]["name"].endswith("-republish")
        )
        ports = {p["port"] for rule in policy["spec"]["egress"] for p in rule["ports"]}
        self.assertEqual(ports - {53, 5353}, {5432, 6379})

    def test_runs_restricted_and_once(self) -> None:
        job = self.job()
        self.assertEqual(job["spec"]["backoffLimit"], 0)
        pod = job["spec"]["template"]["spec"]
        self.assertFalse(pod["automountServiceAccountToken"])
        self.assertTrue(pod["containers"][0]["securityContext"]["readOnlyRootFilesystem"])


class DeadLettersJob(unittest.TestCase):
    """The command for failed events: never part of a release, and it holds no signing key."""

    ASK = ("--set", "deadLetters.args={list}", "--show-only", "templates/dead-letters-job.yaml")

    def job(self, *args: str) -> dict:
        rendered = objects(render(extra_args=[*args, *self.ASK]).stdout)
        return next(d for d in rendered if d["kind"] == "Job")

    def test_passes_the_arguments_through_and_runs_once(self) -> None:
        job = self.job()
        self.assertEqual(job["spec"]["backoffLimit"], 0)
        pod = job["spec"]["template"]["spec"]
        self.assertFalse(pod["automountServiceAccountToken"])
        container = pod["containers"][0]
        self.assertEqual(container["command"], ["node", "dist/processes/dead-letters.js"])
        self.assertEqual(container["args"], ["list"])
        self.assertTrue(container["securityContext"]["readOnlyRootFilesystem"])

    def test_holds_the_two_logins_and_no_signing_key(self) -> None:
        env = {e["name"] for e in self.job()["spec"]["template"]["spec"]["containers"][0]["env"]}
        self.assertIn("DATABASE_URL", env)
        self.assertIn("EVENTS_RELAY_DATABASE_URL", env)
        self.assertFalse({n for n in env if "SIGNING" in n or n == "DATABASE_MIGRATION_URL"})

    def test_is_told_the_same_opt_outs_from_verified_tls(self) -> None:
        outs = ("--set", "database.allowPlaintext=true", "--set", "valkey.allowPlaintext=true")
        env = {e["name"] for e in self.job(*outs)["spec"]["template"]["spec"]["containers"][0]["env"]}
        self.assertLessEqual({"DATABASE_ALLOW_PLAINTEXT", "VALKEY_ALLOW_PLAINTEXT"}, env)

    def test_may_reach_the_database_and_valkey_only(self) -> None:
        policy = next(
            d
            for d in objects(render().stdout)
            if d["kind"] == "NetworkPolicy" and d["metadata"]["name"].endswith("-dead-letters")
        )
        ports = {p["port"] for rule in policy["spec"]["egress"] for p in rule["ports"]}
        self.assertEqual(ports - {53, 5353}, {5432, 6379})


class AttachmentSweeperJob(unittest.TestCase):
    def test_it_is_told_the_client_and_neither_the_release(self) -> None:
        for label, spec in pod_specs(objects(render().stdout)):
            if label.startswith("CronJob/") and label.endswith("-attachment-sweeper"):
                env = {e["name"]: e for e in spec["containers"][0]["env"]}
                self.assertEqual(env["CLIENT_NAME"]["value"], "ci-client")
                self.assertNotIn("APP_VERSION", env)
                self.assertNotIn("APP_COMMIT", env)
                return
        raise AssertionError("no attachment sweeper CronJob")


class VerifiedTransport(unittest.TestCase):
    """The application refuses a URL without verified TLS; the chart passes the opt-outs."""

    OPT_OUTS = {
        "-api": {
            "DATABASE_ALLOW_PLAINTEXT",
            "VALKEY_ALLOW_PLAINTEXT",
            "SESSION_VALKEY_ALLOW_PLAINTEXT",
            "S3_ALLOW_PLAINTEXT",
        },
        "-relay": {"DATABASE_ALLOW_PLAINTEXT", "VALKEY_ALLOW_PLAINTEXT"},
        "-worker": {
            "DATABASE_ALLOW_PLAINTEXT",
            "VALKEY_ALLOW_PLAINTEXT",
            "S3_ALLOW_PLAINTEXT",
        },
        "-attachment-sweeper": {"DATABASE_ALLOW_PLAINTEXT"},
        "-migrate": {"DATABASE_ALLOW_PLAINTEXT"},
    }
    ALL_ON = {
        "database": {"allowPlaintext": True},
        "valkey": {"allowPlaintext": True},
        "session": {"valkeyAllowPlaintext": True},
        "objectStorage": {"allowPlaintext": True},
    }

    def opt_outs(self, overrides: dict | None) -> dict[str, set[str]]:
        found = {}
        for label, spec in pod_specs(objects(render(overrides).stdout)):
            (suffix,) = [s for s in (*self.OPT_OUTS, "-web", "-key-guard", "-virus-scanner", "-renderer") if label.endswith(s)]
            env = [e for c in spec["containers"] for e in c.get("env", [])]
            names = {e["name"] for e in env if e["name"].endswith("_ALLOW_PLAINTEXT")}
            self.assertTrue(
                all(e["value"] == "true" for e in env if e["name"] in names), label
            )
            found[suffix] = names
        return found

    def test_a_storage_endpoint_in_clear_text_needs_the_opt_out(self) -> None:
        plain = {"objectStorage": {"endpoint": "http://files.internal:9000"}}
        refused = render(plain, check=False)
        self.assertNotEqual(refused.returncode, 0)
        # helm names the path as `objectStorage.endpoint` or `/objectStorage/endpoint`.
        self.assertRegex(refused.stderr, r"objectStorage[./]endpoint")
        plain["objectStorage"]["allowPlaintext"] = True
        self.assertEqual(render(plain, check=False).returncode, 0)

    def test_no_process_opts_out_by_default(self) -> None:
        self.assertEqual(set().union(*self.opt_outs(None).values()), set())

    def test_each_process_gets_the_opt_outs_of_the_servers_it_uses(self) -> None:
        found = self.opt_outs(self.ALL_ON)
        self.assertEqual({k: found[k] for k in self.OPT_OUTS}, self.OPT_OUTS)

    def test_the_republish_job_gets_them_too(self) -> None:
        job = {
            "republish": {
                "consumer": "notifications.planner",
                "since": "2027-01-31T08:00:00Z",
            }
        }
        rendered = render({**self.ALL_ON, **job}, ["--show-only", "templates/republish-job.yaml"])
        (created,) = objects(rendered.stdout)
        (container,) = created["spec"]["template"]["spec"]["containers"]
        names = {e["name"] for e in container["env"]}
        self.assertLessEqual(self.OPT_OUTS["-relay"], names)

    def test_the_migration_job_runs_the_production_rules(self) -> None:
        (job,) = [o for o in objects(render().stdout) if o["kind"] == "Job"]
        (container,) = job["spec"]["template"]["spec"]["containers"]
        env = {e["name"]: e.get("value") for e in container["env"]}
        self.assertEqual(env["DEPLOYMENT_PROFILE"], "production")


class Lint(unittest.TestCase):
    def test_helm_lint_with_ci_values(self) -> None:
        helm = require(HELM, "helm")
        run([helm, "lint", str(CHART), "--strict", "-f", str(CI_VALUES)])


class Rendered(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.rendered = render().stdout
        cls.objs = objects(cls.rendered)
        cls.values = yaml.safe_load(CI_VALUES.read_text(encoding="utf-8"))

    def test_expected_objects_exist(self) -> None:
        kinds = {(o["kind"], o["metadata"]["name"]) for o in self.objs}
        for kind in (
            "Deployment",
            "Service",
            "PodDisruptionBudget",
            "HorizontalPodAutoscaler",
        ):
            # api, web, relay and worker have a Deployment and a budget; only api and web
            # have a Service and an autoscaler.
            # The key guard has a Deployment only: one replica, and a gap harms nothing.
            # The virus scanner and the renderer have a Deployment and a Service.
            expected = {"Deployment": 7, "PodDisruptionBudget": 4, "Service": 4}.get(kind, 2)
            self.assertEqual(len([k for k in kinds if k[0] == kind]), expected, kind)
        self.assertEqual(len([k for k in kinds if k[0] == "Job"]), 1)
        self.assertIn("Ingress", {k[0] for k in kinds})
        self.assertEqual(len([k for k in kinds if k[0] == "CronJob"]), 1)
        # default deny, web, api, relay, worker, key guard, virus scanner, renderer, sweeper, and
        # the republish, dead-letters and migration Jobs
        self.assertEqual(len([k for k in kinds if k[0] == "NetworkPolicy"]), 12)

    def test_restricted_v2_pod_specs(self) -> None:
        specs = pod_specs(self.objs)
        # api, web, relay, worker, key guard, virus scanner, renderer, migration Job, sweeper
        self.assertEqual(len(specs), 9)
        for label, spec in specs:
            with self.subTest(workload=label):
                pod_sc = spec.get("securityContext", {})
                self.assertIs(pod_sc.get("runAsNonRoot"), True)
                self.assertEqual(
                    pod_sc.get("seccompProfile", {}).get("type"), "RuntimeDefault"
                )
                # OpenShift assigns these from the namespace range; a fixed value is rejected
                # by restricted-v2 (or pins a UID that may be outside the range).
                # Two named exceptions, both unmodified images: ClamAV starts as root unless given
                # its own user by number (RULINGS section 15), and the renderer names its user, so
                # the kubelet cannot tell it is not root without the number.
                scanner = label == "Deployment/rel-pm-platform-virus-scanner"
                renderer = label == "Deployment/rel-pm-platform-renderer"
                fixed = ("runAsUser", "runAsGroup", "fsGroup")
                if scanner:
                    self.assertEqual([pod_sc.get(key) for key in fixed], [100, 101, 101])
                if renderer:
                    self.assertEqual([pod_sc.get(key) for key in fixed], [1001, 1001, None])
                for forbidden in (
                    *(() if scanner or renderer else fixed),
                    "supplementalGroups",
                    "seLinuxOptions",
                ):
                    self.assertNotIn(forbidden, pod_sc)
                for forbidden in ("hostNetwork", "hostPID", "hostIPC"):
                    self.assertNotIn(forbidden, spec)
                self.assertIs(spec.get("automountServiceAccountToken"), False)
                # Scratch space, and for the API alone the key store's three Secret files.
                allowed = {"tmp": "emptyDir"}
                if label.startswith("Deployment/") and label.endswith("-api"):
                    allowed |= dict.fromkeys(KEY_STORE_VOLUMES, "secret")
                if label.endswith("-key-guard"):
                    allowed |= dict.fromkeys(GUARD_SECRETS, "secret")
                    allowed["backups"] = "persistentVolumeClaim"
                if scanner:
                    allowed |= {
                        "config": "configMap",
                        "signatures": "emptyDir",
                        "updates-tmp": "emptyDir",
                    }
                if renderer:
                    allowed |= {"home": "emptyDir", "no-fonts": "emptyDir"}
                for volume in spec.get("volumes", []):
                    self.assertEqual(
                        set(volume) - {"name"}, {allowed[volume["name"]]}, volume
                    )
                self.assertTrue(spec["containers"])
                for container in spec["containers"] + spec.get("initContainers", []):
                    sc = container["securityContext"]
                    self.assertIs(sc.get("allowPrivilegeEscalation"), False)
                    self.assertIs(sc.get("privileged"), False)
                    self.assertIs(sc.get("readOnlyRootFilesystem"), True)
                    self.assertIs(sc.get("runAsNonRoot"), True)
                    self.assertEqual(sc.get("capabilities"), {"drop": ["ALL"]})
                    self.assertEqual(
                        sc.get("seccompProfile", {}).get("type"), "RuntimeDefault"
                    )
                    for forbidden in ("runAsUser", "runAsGroup", "seLinuxOptions"):
                        self.assertNotIn(forbidden, sc)
                    self.assertTrue(container["resources"]["requests"])
                    self.assertTrue(container["resources"]["limits"])
                    for mount in container.get("volumeMounts", []):
                        if mount["name"] == "backups":
                            self.assertEqual(mount["mountPath"], "/backups")
                        elif scanner and mount["name"] == "config":
                            self.assertEqual(mount["mountPath"], "/etc/clamav")
                            self.assertIs(mount["readOnly"], True)
                        elif scanner and mount["name"] == "signatures":
                            self.assertIn(mount["mountPath"], ("/var/lib/clamav", "/signatures"))
                        elif renderer and mount["name"] == "home":
                            self.assertEqual(mount["mountPath"], "/home/gotenberg")
                        elif renderer and mount["name"] == "no-fonts":
                            self.assertIs(mount["readOnly"], True)
                        elif mount["name"] in KEY_STORE_VOLUMES + GUARD_SECRETS:
                            self.assertIs(mount["readOnly"], True)
                        else:
                            self.assertEqual(mount["mountPath"], "/tmp")

    def test_service_accounts_do_not_mount_tokens(self) -> None:
        accounts = [o for o in self.objs if o["kind"] == "ServiceAccount"]
        self.assertEqual(len(accounts), 2)
        for account in accounts:
            self.assertIs(account.get("automountServiceAccountToken"), False)

    def test_probes_use_the_real_health_endpoints(self) -> None:
        expected = {
            "api": ("/api/health", "/api/ready"),
            "web": ("/healthz", "/healthz"),
            "relay": ("/healthz", "/readyz"),
            "worker": ("/healthz", "/readyz"),
        }
        for obj in self.objs:
            if obj["kind"] != "Deployment":
                continue
            component = obj["metadata"]["labels"]["app.kubernetes.io/component"]
            container = obj["spec"]["template"]["spec"]["containers"][0]
            if component == "virus-scanner":  # Its own check: clamd answers PING, not HTTP.
                for probe in ("startupProbe", "livenessProbe", "readinessProbe"):
                    self.assertEqual(container[probe]["exec"]["command"], ["clamdcheck.sh"])
                continue
            if component == "key-guard":  # No listener: its loop's heartbeat file.
                for probe in ("livenessProbe", "readinessProbe"):
                    self.assertIn("heartbeat", container[probe]["exec"]["command"][2])
                self.assertGreater(obj["spec"]["minReadySeconds"], 0)
                continue
            if component == "renderer":  # One health route, and one replica.
                for probe in ("startupProbe", "livenessProbe", "readinessProbe"):
                    self.assertEqual(container[probe]["httpGet"]["path"], "/health")
                continue
            live, ready = expected[component]
            self.assertEqual(container["livenessProbe"]["httpGet"]["path"], live)
            self.assertEqual(container["readinessProbe"]["httpGet"]["path"], ready)
            self.assertEqual(container["startupProbe"]["httpGet"]["path"], live)
            spreads = obj["spec"]["template"]["spec"]["topologySpreadConstraints"]
            self.assertTrue(spreads)
            for spread in spreads:
                self.assertEqual(
                    spread["labelSelector"]["matchLabels"][
                        "app.kubernetes.io/component"
                    ],
                    component,
                )

    def test_only_the_migration_job_gets_the_migrator_secret(self) -> None:
        migrator = self.values["database"]["migrator"]["secretRef"]["name"]
        for label, spec in pod_specs(self.objs):
            text = yaml.safe_dump(spec)
            references = migrator in text or "DATABASE_MIGRATION_URL" in text
            if label.startswith("Job/"):
                self.assertTrue(references, f"{label} must receive the migrator URL")
                # The Job must not also get the runtime login.
                self.assertNotIn(
                    self.values["database"]["app"]["secretRef"]["name"], text
                )
            else:
                self.assertFalse(
                    references, f"{label} must not reference the migrator secret"
                )
        # Nothing else in the release (ConfigMaps, policies, SAs) names it either.
        for obj in self.objs:
            if obj["kind"] not in ("Deployment", "Job"):
                self.assertNotIn(migrator, yaml.safe_dump(obj))

    def test_the_sweeper_holds_its_own_login_and_the_list_and_delete_identity(
        self,
    ) -> None:
        (spec,) = [s for label, s in pod_specs(self.objs) if label.startswith("CronJob/")]
        (container,) = spec["containers"]
        secrets = [e["name"] for e in container["env"] if "valueFrom" in e]
        self.assertEqual(
            secrets,
            [
                "ATTACHMENT_SWEEPER_DATABASE_URL",
                "S3_ACCESS_KEY_ID",
                "S3_SECRET_ACCESS_KEY",
            ],
        )

    def test_the_sweeper_holds_no_storage_identity_while_the_sweep_is_off(
        self,
    ) -> None:
        documents = objects(render({"worker": {"orphanSweep": "off"}}).stdout)
        (spec,) = [s for label, s in pod_specs(documents) if label.startswith("CronJob/")]
        (container,) = spec["containers"]
        env = {e["name"]: e for e in container["env"]}
        self.assertEqual([name for name in env if name.startswith("S3_")], [])
        secrets = [name for name, e in env.items() if "valueFrom" in e]
        self.assertEqual(secrets, ["ATTACHMENT_SWEEPER_DATABASE_URL"])

    def test_only_the_sweeper_cronjob_gets_the_sweeper_secret(self) -> None:
        sweeper = self.values["database"]["attachmentSweeper"]["secretRef"]["name"]
        for label, spec in pod_specs(self.objs):
            text = yaml.safe_dump(spec)
            references = sweeper in text or "ATTACHMENT_SWEEPER_DATABASE_URL" in text
            if label.startswith("CronJob/"):
                self.assertTrue(references, f"{label} must receive the sweeper URL")
                self.assertNotIn("DATABASE_MIGRATION_URL", text)
            else:
                self.assertFalse(
                    references, f"{label} must not reference the sweeper secret"
                )
        for obj in self.objs:
            if obj["kind"] not in ("CronJob",):
                self.assertNotIn(sweeper, yaml.safe_dump(obj))

    def test_sweeper_cronjob_runs_the_built_sweeper_on_a_schedule(self) -> None:
        (cron,) = [o for o in self.objs if o["kind"] == "CronJob"]
        self.assertEqual(cron["spec"]["concurrencyPolicy"], "Forbid")
        self.assertEqual(cron["spec"]["schedule"], "*/30 * * * *")
        (container,) = cron["spec"]["jobTemplate"]["spec"]["template"]["spec"][
            "containers"
        ]
        self.assertEqual(
            container["command"],
            ["node", "dist/modules/attachments/cli/sweep-attachments.js"],
        )

    def test_migration_job_is_a_pre_install_and_pre_upgrade_hook(self) -> None:
        (job,) = [o for o in self.objs if o["kind"] == "Job"]
        annotations = job["metadata"]["annotations"]
        self.assertEqual(annotations["helm.sh/hook"], "pre-install,pre-upgrade")
        self.assertEqual(
            annotations["helm.sh/hook-delete-policy"], "before-hook-creation"
        )
        self.assertEqual(
            job["spec"]["template"]["spec"]["containers"][0]["command"],
            ["node", "migrate.mjs"],
        )
        self.assertEqual(job["spec"]["template"]["spec"]["restartPolicy"], "Never")

    def test_api_gets_runtime_url_and_production_profile(self) -> None:
        api = next(
            o
            for o in self.objs
            if o["kind"] == "Deployment" and o["metadata"]["name"].endswith("-api")
        )
        env = {
            e["name"]: e
            for e in api["spec"]["template"]["spec"]["containers"][0]["env"]
        }
        self.assertEqual(env["DEPLOYMENT_PROFILE"]["value"], "production")
        self.assertEqual(env["NODE_ENV"]["value"], "production")
        # The client comes from the values; version and commit come from the image alone.
        self.assertEqual(env["CLIENT_NAME"]["value"], "ci-client")
        self.assertNotIn("APP_VERSION", env)
        self.assertNotIn("APP_COMMIT", env)
        # Production has no telemetry default (ADR-0018 O3): the chart sets it explicitly.
        self.assertEqual(env["TELEMETRY_MODE"]["value"], "off")
        self.assertEqual(env["S3_ACCEPT_UNRESTRICTED_UPLOAD_IDENTITY"]["value"], "false")
        self.assertEqual(
            env["DATABASE_URL"]["valueFrom"]["secretKeyRef"]["name"], "pm-db-app"
        )
        self.assertNotIn("DATABASE_MIGRATION_URL", env)
        # Credentials only ever come from Secrets.
        for name in (
            "S3_ACCESS_KEY_ID",
            "S3_SECRET_ACCESS_KEY",
            "S3_UPLOAD_ACCESS_KEY_ID",
            "S3_UPLOAD_SECRET_ACCESS_KEY",
            "OIDC_CLIENT_SECRET",
            "VALKEY_URL",
        ):
            self.assertIn("secretKeyRef", env[name]["valueFrom"], name)

    def test_the_api_is_given_no_mail_setting(self) -> None:
        # Only the key guard sends mail; the internet-facing API must not hold its login.
        for label, spec in pod_specs(self.objs):
            names = {e["name"] for c in spec["containers"] for e in c.get("env", [])}
            if label.endswith("-key-guard"):
                self.assertIn("SMTP_PASSWORD", names)
            else:
                self.assertEqual(
                    {n for n in names if n.startswith(("SMTP_", "MAIL_"))}, set(), label
                )

    def test_documents_by_email_give_the_api_the_sealing_key_only(self) -> None:
        on = {
            "documentMail": {
                "enabled": True,
                "sealingKey": {
                    "secretRef": {"name": "pm-mail"},
                    "earlierKeysKey": "EARLIER",
                },
            },
            "smtp": {"port": 2525},
        }
        rendered = objects(render(on).stdout)
        names = {
            label.rsplit("-", 1)[-1]: {
                e["name"]
                for c in spec["containers"]
                for e in c.get("env", [])
                if e["name"].startswith("MAIL_")
            }
            for label, spec in pod_specs(rendered)
        }
        sealing = {
            "MAIL_ADDRESS_SEALING_KEY",
            "MAIL_ADDRESS_SEALING_KEY_ID",
            "MAIL_ADDRESS_EARLIER_KEYS",
        }
        self.assertEqual(names["api"], sealing)
        self.assertLessEqual(sealing | {"MAIL_SMTP_HOST", "MAIL_FROM"}, names["worker"])
        self.assertEqual(names["relay"], set())
        ports = {
            obj["metadata"]["name"].rsplit("-", 1)[-1]: {
                port["port"]
                for rule in obj["spec"].get("egress", [])
                for port in rule.get("ports", [])
            }
            for obj in rendered
            if obj["kind"] == "NetworkPolicy"
        }
        self.assertIn(2525, ports["worker"])
        self.assertNotIn(2525, ports["relay"])

    def test_image_digest_wins_over_tag(self) -> None:
        api = next(
            o
            for o in self.objs
            if o["kind"] == "Deployment" and o["metadata"]["name"].endswith("-api")
        )
        web = next(
            o
            for o in self.objs
            if o["kind"] == "Deployment" and o["metadata"]["name"].endswith("-web")
        )
        self.assertEqual(
            api["spec"]["template"]["spec"]["containers"][0]["image"],
            "registry.example.test/pm/api@" + self.values["image"]["api"]["digest"],
        )
        self.assertEqual(
            web["spec"]["template"]["spec"]["containers"][0]["image"],
            "registry.example.test/pm/web:ci",
        )
        both = objects(render({"image": {"api": {"tag": "ignored"}}}).stdout)
        api2 = next(
            o
            for o in both
            if o["kind"] == "Deployment" and o["metadata"]["name"].endswith("-api")
        )
        self.assertNotIn(
            "ignored", api2["spec"]["template"]["spec"]["containers"][0]["image"]
        )

    def test_network_policy_isolates_the_api(self) -> None:
        policies = {
            o["metadata"]["name"].rsplit("-", 1)[-1]: o
            for o in self.objs
            if o["kind"] == "NetworkPolicy"
        }
        deny = policies["deny"]["spec"]
        self.assertEqual(deny["podSelector"], {})
        self.assertEqual(set(deny["policyTypes"]), {"Ingress", "Egress"})
        self.assertNotIn("ingress", deny)
        self.assertNotIn("egress", deny)
        api_ingress = policies["api"]["spec"]["ingress"]
        self.assertEqual(len(api_ingress), 1)
        (peer,) = api_ingress[0]["from"]
        self.assertEqual(
            peer["podSelector"]["matchLabels"]["app.kubernetes.io/component"], "web"
        )
        self.assertNotIn("namespaceSelector", peer)
        # The ingress controller reaches the web edge and nothing else.
        self.assertIn(
            "namespaceSelector", policies["web"]["spec"]["ingress"][0]["from"][0]
        )
        self.assertNotIn("ingress", policies["migrate"]["spec"])

    def test_identity_admin_gives_its_key_to_the_worker_only(self) -> None:
        enabled = {
            "identityAdmin": {
                "enabled": True,
                "clientSecretRef": {"name": "pm-identity-admin"},
            },
            "oidc": {"issuerUrl": "https://id.example.test:8443/auth/realms/pm"},
        }

        def env_of(objs: list[dict], component: str) -> dict[str, dict]:
            (spec,) = [
                spec
                for label, spec in pod_specs(objs)
                if label.startswith("Deployment/") and label.endswith(f"-{component}")
            ]
            return {item["name"]: item for item in spec["containers"][0]["env"]}

        on = objects(render(enabled).stdout)
        worker = env_of(on, "worker")
        self.assertEqual(
            worker["IDENTITY_ADMIN_URL"]["value"], "https://id.example.test:8443/auth"
        )
        self.assertEqual(
            worker["IDENTITY_ADMIN_CLIENT_SECRET"]["valueFrom"]["secretKeyRef"]["name"],
            "pm-identity-admin",
        )
        api = env_of(on, "api")
        self.assertIn("IDENTITY_ADMIN_CLIENT_ID", api)
        self.assertNotIn("IDENTITY_ADMIN_CLIENT_SECRET", api)
        self.assertNotIn("IDENTITY_ADMIN_CLIENT_ID", env_of(on, "relay"))
        (policy,) = [
            o
            for o in on
            if o["kind"] == "NetworkPolicy" and o["metadata"]["name"].endswith("-worker")
        ]
        ports = [p["port"] for rule in policy["spec"]["egress"] for p in rule["ports"]]
        self.assertIn(8443, ports)

        off = objects(render().stdout)
        for component in ("api", "worker"):
            names = env_of(off, component)
            self.assertFalse([n for n in names if n.startswith("IDENTITY_ADMIN_")])

    def test_identity_admin_absent_from_the_values_is_off(self) -> None:
        # What `helm upgrade --reuse-values` gives for a release older than the block.
        result = render(extra_args=["--set", "identityAdmin=null"])
        self.assertNotIn("IDENTITY_ADMIN_", result.stdout)

    def test_identity_admin_needs_the_name_of_its_key(self) -> None:
        result = render({"identityAdmin": {"enabled": True}}, check=False)
        self.assertNotEqual(result.returncode, 0)

    def test_the_api_service_is_never_published(self) -> None:
        for obj in self.objs:
            if obj["kind"] == "Ingress":
                for rule in obj["spec"]["rules"]:
                    for path in rule["http"]["paths"]:
                        self.assertTrue(
                            path["backend"]["service"]["name"].endswith("-web")
                        )
        for obj in self.objs:
            if obj["kind"] == "Service":
                self.assertEqual(obj["spec"]["type"], "ClusterIP")

    def test_route_option_renders_an_edge_tls_route(self) -> None:
        objs = objects(
            render(
                {
                    "ingress": {"enabled": False},
                    "route": {"enabled": True, "host": "pm.example.test"},
                }
            ).stdout
        )
        (route,) = [o for o in objs if o["kind"] == "Route"]
        self.assertEqual(route["spec"]["tls"]["termination"], "edge")
        self.assertEqual(
            route["spec"]["tls"]["insecureEdgeTerminationPolicy"], "Redirect"
        )
        self.assertTrue(route["spec"]["to"]["name"].endswith("-web"))
        self.assertFalse([o for o in objs if o["kind"] == "Ingress"])


def policies_by_role(objs: list[dict]) -> dict[str, dict]:
    return {
        o["metadata"]["name"].rsplit("-", 1)[-1]: o
        for o in objs
        if o["kind"] == "NetworkPolicy"
    }


def egress_ports(rule: dict) -> set[tuple[str, int]]:
    return {(p["protocol"], int(p["port"])) for p in rule.get("ports", [])}


def is_dns_rule(rule: dict, dns_ports: list[int]) -> bool:
    """Egress to any namespace on UDP and TCP of every DNS port."""
    return rule.get("to") == [{"namespaceSelector": {}}] and egress_ports(rule) == {
        (proto, port) for port in dns_ports for proto in ("UDP", "TCP")
    }


def external_rules(policy: dict) -> list[dict]:
    return [
        r
        for r in policy["spec"]["egress"]
        if any("ipBlock" in peer for peer in r["to"])
    ]


class NetworkEgress(unittest.TestCase):
    DNS = [53, 5353]

    def policies(self, overrides: dict | None = None) -> dict[str, dict]:
        return policies_by_role(objects(render(overrides).stdout))

    def test_every_workload_may_resolve_dns_over_udp_and_tcp(self) -> None:
        policies = self.policies()
        for role in ("web", "api", "relay", "worker", "migrate", "sweeper"):
            with self.subTest(policy=role):
                rules = policies[role]["spec"]["egress"]
                self.assertTrue(
                    any(is_dns_rule(rule, self.DNS) for rule in rules),
                    f"{role}: no egress rule for DNS on UDP and TCP of {self.DNS}",
                )

    def test_dns_ports_follow_the_values(self) -> None:
        policies = self.policies({"networkPolicy": {"dnsPorts": [53]}})
        for role in ("web", "api", "relay", "worker", "migrate", "sweeper"):
            self.assertTrue(
                any(is_dns_rule(r, [53]) for r in policies[role]["spec"]["egress"]),
                role,
            )

    def test_web_egress_is_the_api_and_dns_only(self) -> None:
        rules = self.policies()["web"]["spec"]["egress"]
        self.assertEqual(len(rules), 2)
        api_rules = [r for r in rules if not is_dns_rule(r, self.DNS)]
        self.assertEqual(len(api_rules), 1)
        (peer,) = api_rules[0]["to"]
        self.assertEqual(
            peer["podSelector"]["matchLabels"]["app.kubernetes.io/component"], "api"
        )
        self.assertNotIn("namespaceSelector", peer)
        self.assertNotIn("ipBlock", peer)
        self.assertEqual(egress_ports(api_rules[0]), {("TCP", 3000)})

    def test_api_external_egress_ports_follow_the_endpoints(self) -> None:
        (rule,) = external_rules(self.policies()["api"])
        # PostgreSQL, Valkey, HTTPS (S3 and OIDC), SMTP submission.
        self.assertEqual(
            egress_ports(rule),
            {
                ("TCP", 5432),
                ("TCP", 6379),
                ("TCP", 443),
                ("TCP", 587),
                ("TCP", 8200),
            },
        )
        self.assertEqual(rule["to"], [{"ipBlock": {"cidr": "10.0.0.0/8"}}])

    def test_smtp_port_change_changes_egress(self) -> None:
        (rule,) = external_rules(self.policies({"smtp": {"port": 465}})["api"])
        self.assertIn(("TCP", 465), egress_ports(rule))
        self.assertNotIn(("TCP", 587), egress_ports(rule))

    def test_database_valkey_and_url_ports_change_egress(self) -> None:
        policies = self.policies(
            {
                "database": {"port": 6432},
                "valkey": {"port": 6380},
                "objectStorage": {"endpoint": "https://s3.example.test:9000"},
                "oidc": {"issuerUrl": "https://id.example.test:8443/realms/pm"},
            }
        )
        (rule,) = external_rules(policies["api"])
        self.assertEqual(
            egress_ports(rule),
            {
                ("TCP", 6432),
                ("TCP", 6380),
                ("TCP", 9000),
                ("TCP", 8443),
                ("TCP", 587),
                ("TCP", 8200),
            },
        )
        (job_rule,) = external_rules(policies["migrate"])
        self.assertEqual(egress_ports(job_rule), {("TCP", 6432)})

    def test_sweeper_egress_is_the_database_only(self) -> None:
        policies = self.policies({"worker": {"orphanSweep": "off"}})
        (rule,) = external_rules(policies["sweeper"])
        ports = sorted(p["port"] for p in rule["ports"])
        # CI values: database.port 5432. Without the sweep's storage identity the sweeper
        # only closes rows, and never touches the object store.
        self.assertEqual(ports, [5432])
        self.assertNotIn("ingress", policies["sweeper"]["spec"])

    def test_sweeper_with_the_storage_identity_also_reaches_the_object_store(
        self,
    ) -> None:
        for mode in ("dry-run", "delete"):
            with self.subTest(mode):
                policies = self.policies({"worker": {"orphanSweep": mode}})
                (rule,) = external_rules(policies["sweeper"])
                self.assertEqual(egress_ports(rule), {("TCP", 5432), ("TCP", 443)})
                # The same address ranges as every workload that reaches the store.
                self.assertEqual(rule["to"], [{"ipBlock": {"cidr": "10.0.0.0/8"}}])
                self.assertEqual(len(policies["sweeper"]["spec"]["egress"]), 2)
                self.assertNotIn("ingress", policies["sweeper"]["spec"])

    def test_no_other_workload_gained_egress_for_the_sweeper(self) -> None:
        without = self.policies({"worker": {"orphanSweep": "off"}})
        policies = self.policies()
        self.assertEqual(set(policies), set(without))
        for role in sorted(set(policies) - {"sweeper"}):
            with self.subTest(policy=role):
                self.assertEqual(
                    policies[role]["spec"].get("egress"),
                    without[role]["spec"].get("egress"),
                )
        database, valkey = ("TCP", 5432), ("TCP", 6379)
        expected = {
            "api": {database, valkey, ("TCP", 443), ("TCP", 587), ("TCP", 8200)},
            "relay": {database, valkey},
            "worker": {database, valkey, ("TCP", 443)},
            "republish": {database, valkey},
            "migrate": {database},
        }
        for role, ports in expected.items():
            with self.subTest(ports_of=role):
                (rule,) = external_rules(policies[role])
                self.assertEqual(egress_ports(rule), ports)
        self.assertEqual(external_rules(policies["web"]), [])

    def test_plain_http_s3_endpoint_uses_port_80(self) -> None:
        (rule,) = external_rules(
            self.policies(
                {
                    "objectStorage": {
                        "endpoint": "http://minio.example.test",
                        "allowPlaintext": True,
                    }
                }
            )["api"]
        )
        self.assertIn(("TCP", 80), egress_ports(rule))

    def test_empty_cidrs_fail_the_render(self) -> None:
        result = render(
            {"networkPolicy": {"egress": {"externalCidrs": []}}}, check=False
        )
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("externalCidrs is empty", result.stderr)

    def test_default_values_have_no_any_address_egress(self) -> None:
        values = yaml.safe_load((CHART / "values.yaml").read_text(encoding="utf-8"))
        egress = values["networkPolicy"]["egress"]
        self.assertEqual(egress["externalCidrs"], [])
        self.assertIs(egress["allowAnyExternalEgress"], False)

    def test_explicit_any_address_opt_in_renders_and_is_port_limited(self) -> None:
        policies = self.policies(
            {
                "networkPolicy": {
                    "egress": {"externalCidrs": [], "allowAnyExternalEgress": True}
                }
            }
        )
        for role in ("api", "migrate"):
            (rule,) = external_rules(policies[role])
            self.assertEqual(rule["to"], [{"ipBlock": {"cidr": "0.0.0.0/0"}}])
            self.assertTrue(rule["ports"])

    def test_disabled_network_policy_needs_no_cidrs(self) -> None:
        result = render(
            {
                "networkPolicy": {"enabled": False, "egress": {"externalCidrs": []}},
                "virusScanner": {"allowWithoutNetworkPolicy": True},
            },
            check=False,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertFalse(
            [o for o in objects(result.stdout) if o["kind"] == "NetworkPolicy"]
        )

    def test_migration_job_is_cleaned_up_after_it_finishes(self) -> None:
        (job,) = [o for o in objects(render().stdout) if o["kind"] == "Job"]
        self.assertEqual(job["spec"]["ttlSecondsAfterFinished"], 3600)
        (job,) = [
            o
            for o in objects(
                render({"migration": {"ttlSecondsAfterFinished": 60}}).stdout
            )
            if o["kind"] == "Job"
        ]
        self.assertEqual(job["spec"]["ttlSecondsAfterFinished"], 60)


class Kubeconform(unittest.TestCase):
    def test_rendered_objects_are_valid_kubernetes(self) -> None:
        kubeconform = require(KUBECONFORM, "kubeconform")
        for label, overrides in (
            ("ingress", None),
            ("route", {"ingress": {"enabled": False}, "route": {"enabled": True}}),
            (
                "no-networkpolicy",
                {
                    "networkPolicy": {"enabled": False},
                    "virusScanner": {"allowWithoutNetworkPolicy": True},
                },
            ),
        ):
            with self.subTest(variant=label):
                rendered = render(overrides).stdout
                with tempfile.NamedTemporaryFile(
                    "w", suffix=".yaml", delete=False
                ) as handle:
                    handle.write(rendered)
                try:
                    # Route is an OpenShift CRD kubeconform has no schema for; the Route test
                    # above asserts its fields instead.
                    run(
                        [
                            kubeconform,
                            "-strict",
                            "-summary",
                            "-kubernetes-version",
                            KUBERNETES_VERSION,
                            "-skip",
                            "Route",
                            handle.name,
                        ]
                    )
                finally:
                    os.unlink(handle.name)


if __name__ == "__main__":
    unittest.main()
