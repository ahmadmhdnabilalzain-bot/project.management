# Tool versions: single source for local use. .github/workflows/ci.yml MUST
# use the same versions (and checksums for the downloaded binaries).
MARKDOWNLINT_CLI2_VERSION := 0.24.2
ACTIONLINT_VERSION        := 1.7.12
ZIZMOR_VERSION            := 1.33.1
GITLEAKS_VERSION          := 8.30.1
TRIVY_VERSION             := 0.77.0
HELM_VERSION              := 3.22.2
KUBECONFORM_VERSION       := 0.8.0

.DEFAULT_GOAL := help
.PHONY: help install dev-up dev-down lint typecheck test build lint-md governance lint-workflows secret-scan check

COMPOSE := docker compose -f infra/docker/docker-compose.yml

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-16s %s\n", $$1, $$2}'

install: ## Install dependencies from the lockfile (pnpm, frozen)
	pnpm install --frozen-lockfile

dev-up: ## Start the local stack (postgres, valkey, minio, keycloak, mailpit, gotenberg)
	$(COMPOSE) up -d --wait
	$(COMPOSE) run --rm minio-setup

dev-down: ## Stop the local stack (data volumes are kept; add `-v` by hand to wipe them)
	$(COMPOSE) down

lint: ## ESLint and Prettier across the monorepo
	pnpm lint

typecheck: ## TypeScript type-check across the monorepo
	pnpm typecheck

test: ## Unit and integration tests (integration needs Docker)
	pnpm test

build: ## Build every package and app
	pnpm build

lint-md: ## Lint markdown with markdownlint-cli2
	npx --yes markdownlint-cli2@$(MARKDOWNLINT_CLI2_VERSION)

governance: ## Run governance unit tests, the docs checker, the permission catalogue, traceability, Postgres pin, image pins, Render blueprint, demo seed, R1 coverage and migration draft checks
	@python3 -c "import yaml, jsonschema" 2>/dev/null || { echo "ERROR: missing Python dev dependencies. Run: python3 -m pip install --require-hashes -r requirements-dev.txt" >&2; exit 1; }
	python3 -m unittest discover -s scripts/tests -v
	python3 scripts/check_governance.py
	python3 scripts/check_permission_catalogue.py
	python3 scripts/gen_permission_catalogue.py --check
	python3 scripts/sync_traceability.py --check
	python3 scripts/check_postgres_pin.py
	python3 scripts/check_image_pins.py
	python3 -m unittest discover -s infra/render -p 'test_*.py' -v
	python3 infra/render/validate-blueprint.py
	python3 scripts/check_demo_seed.py
	python3 scripts/check_r1_coverage.py
	python3 scripts/check_migration_drafts.py

lint-workflows: ## Lint workflows with actionlint and zizmor (skipped if not installed)
	@if command -v actionlint >/dev/null 2>&1; then \
		echo "actionlint (CI pins $(ACTIONLINT_VERSION); local: $$(actionlint -version | head -1))"; \
		actionlint || exit 1; \
	else \
		echo "SKIP actionlint: not installed (need $(ACTIONLINT_VERSION); https://github.com/rhysd/actionlint)"; \
	fi
	@if command -v zizmor >/dev/null 2>&1; then \
		echo "zizmor (CI pins $(ZIZMOR_VERSION); local: $$(zizmor --version))"; \
		zizmor --strict-collection .github/workflows/ .github/actions/ || exit 1; \
	else \
		echo "SKIP zizmor: not installed (need $(ZIZMOR_VERSION); e.g. 'pipx install zizmor==$(ZIZMOR_VERSION)')"; \
	fi

secret-scan: ## Scan git history for secrets with gitleaks (skipped if not installed)
	@if command -v gitleaks >/dev/null 2>&1; then \
		echo "gitleaks (CI pins $(GITLEAKS_VERSION); local: $$(gitleaks version))"; \
		gitleaks git --redact --no-banner . || exit 1; \
	else \
		echo "SKIP gitleaks: not installed (need $(GITLEAKS_VERSION); https://github.com/gitleaks/gitleaks/releases)"; \
	fi

.PHONY: story

story: ## Walk the first demo story against the real product (docs/runbooks/story-stack.md)
	python3 scripts/story/run.py test

.PHONY: docker-build-api docker-build-web

docker-build-api: ## Build the API container image (context: repo root; tag pm-api:local)
	docker build -f apps/api/Dockerfile \
		--build-arg APP_VERSION=$${APP_VERSION:-0.0.0-dev} \
		--build-arg APP_COMMIT=$${APP_COMMIT:-$$(git rev-parse HEAD)} \
		-t pm-api:local .

docker-build-web: ## Build the web image (SPA + Caddy edge); set VITE_DEPLOYMENT_PROFILE
	docker build -f apps/web/Dockerfile \
		--build-arg VITE_DEPLOYMENT_PROFILE=$${VITE_DEPLOYMENT_PROFILE:-local} \
		-t pm-web:local .

check: lint-md governance lint-workflows secret-scan lint typecheck test build ## Run every check (docs, workflows, secrets and code)

.PHONY: helm-check

# Renders infra/helm/pm-platform and asserts restricted-v2 settings, secret scoping and schema
# strictness. Needs helm 3 ($$HELM_BIN or PATH) and kubeconform ($$KUBECONFORM_BIN or PATH).
# Locally a missing binary skips those checks; with CI=true it fails.
# CI pins helm $(HELM_VERSION) and kubeconform $(KUBECONFORM_VERSION) with checksums (job helm-check).
helm-check: ## Lint and render the Helm chart; assert restricted-v2, schema and secret scoping
	python3 -m unittest discover -s scripts/tests -p 'check_helm*.py' -v
