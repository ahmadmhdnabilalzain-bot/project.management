"""Unit tests for infra/render/validate-blueprint.py (run offline by `make governance`)."""

import importlib.util
import json
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location(
    "validate_blueprint", HERE / "validate-blueprint.py"
)
validator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(validator)

SCHEMA = json.loads((HERE / "schema" / "render.yaml.json").read_text(encoding="utf-8"))
REAL_BLUEPRINT = HERE.parent.parent / "render.yaml"


def blueprint(*env_vars):
    return {
        "services": [
            {
                "type": "pserv",
                "name": "svc",
                "runtime": "docker",
                "envVars": list(env_vars),
            },
            {"type": "keyvalue", "name": "kv", "ipAllowList": []},
        ]
    }


class ValidateBlueprintTest(unittest.TestCase):
    def problems(self, *env_vars):
        return validator.validate(blueprint(*env_vars), SCHEMA)

    def test_valid_blueprint_passes(self):
        self.assertEqual(
            self.problems(
                {"key": "DATABASE_PASSWORD", "sync": False},
                {"key": "SESSION_SECRET", "generateValue": True},
                {
                    "key": "VALKEY_URL",
                    "fromService": {
                        "type": "keyvalue",
                        "name": "kv",
                        "property": "connectionString",
                    },
                },
                {"key": "LOG_LEVEL", "value": "info"},
            ),
            [],
        )

    def test_literal_password_fails(self):
        problems = self.problems({"key": "DB_PASSWORD", "value": "hunter2"})
        self.assertTrue(
            any("DB_PASSWORD" in p and "sensitive" in p for p in problems), problems
        )

    def test_literal_under_each_sensitive_name_fails(self):
        for name in ("API_TOKEN", "SIGNING_KEY", "CLIENT_SECRET", "DATABASE_URL"):
            with self.subTest(name=name):
                self.assertTrue(self.problems({"key": name, "value": "x"}))

    def test_the_name_of_the_key_provider_may_be_a_literal_and_its_key_may_not(self):
        self.assertEqual(
            self.problems({"key": "CRYPTO_KEY_PROVIDER", "value": "development"}), []
        )
        problems = self.problems({"key": "CRYPTO_DEV_ROOT_KEY", "value": "x"})
        self.assertTrue(any("sensitive" in p for p in problems), problems)

    def test_url_with_embedded_credentials_fails_under_any_name(self):
        problems = self.problems(
            {"key": "UPSTREAM", "value": "https://user:pw@host/db"}
        )
        self.assertTrue(any("credential" in p for p in problems), problems)

    def test_missing_value_without_sync_or_generate_fails(self):
        self.assertTrue(self.problems({"key": "LOG_LEVEL"}))

    def test_from_service_must_point_at_a_service_of_that_type(self):
        problems = self.problems(
            {
                "key": "X_URL",
                "fromService": {
                    "type": "pserv",
                    "name": "nope",
                    "property": "hostport",
                },
            }
        )
        self.assertTrue(any("fromService" in p for p in problems), problems)

    def test_schema_violation_is_reported(self):
        broken = blueprint()
        broken["services"][0]["type"] = "nonsense"
        self.assertTrue(
            any(p.startswith("schema:") for p in validator.validate(broken, SCHEMA))
        )

    def test_a_start_command_with_a_quote_is_refused(self):
        for field in ("dockerCommand", "preDeployCommand"):
            for command in ("sh -c 'exec a b'", 'run "$X"', "run `date`"):
                wanted = blueprint()
                wanted["services"][0][field] = command
                problems = validator.validate(wanted, SCHEMA)
                self.assertTrue(
                    any(f"{field}: holds a quote" in problem for problem in problems),
                    (field, command, problems),
                )

    def test_services_inside_a_project_are_checked_too(self):
        hidden = blueprint({"key": "API_TOKEN", "value": "typed-in"})
        nested = {"projects": [{"name": "p", "environments": [{"name": "demo", "services": hidden["services"]}]}]}
        problems = validator.validate(nested, SCHEMA)
        self.assertTrue(any("API_TOKEN" in problem for problem in problems), problems)

    def test_the_demo_file_store_is_the_one_the_tests_use(self):
        import yaml

        real = yaml.safe_load(REAL_BLUEPRINT.read_text(encoding="utf-8"))
        compose = yaml.safe_load(
            (REAL_BLUEPRINT.parent / "infra" / "docker" / "docker-compose.yml").read_text(encoding="utf-8")
        )
        store = next(s for s in validator.all_services(real) if s["name"] == "pm-demo-files")
        self.assertEqual(store["image"]["url"], compose["services"]["minio"]["image"])

    def test_the_demo_database_is_one_private_instance(self):
        real = validator.yaml.safe_load(REAL_BLUEPRINT.read_text(encoding="utf-8"))
        [database] = real["projects"][0]["environments"][0]["databases"]
        self.assertEqual(database["name"], "pm-demo-db")
        self.assertEqual(database["ipAllowList"], [])
        self.assertEqual(database["postgresMajorVersion"], "18")
        self.assertNotIn(database["databaseName"], ("app", "keycloak"))  # copied, so not the home

    def test_the_real_render_yaml_is_valid(self):
        import yaml

        real = yaml.safe_load(REAL_BLUEPRINT.read_text(encoding="utf-8"))
        self.assertEqual(validator.validate(real, SCHEMA), [])


if __name__ == "__main__":
    unittest.main()
