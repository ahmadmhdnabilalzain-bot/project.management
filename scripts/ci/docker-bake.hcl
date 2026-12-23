# The images we ship, defined once for CI (job `images`) and local use.
# Run from the repository root, which is the build context of all four:
#
#   APP_COMMIT=$(git rev-parse HEAD) docker buildx bake -f scripts/ci/docker-bake.hcl --load
#
# tests: scripts/tests/test_ci_scripts.py checks that every Dockerfile in apps/ and infra/
# has a target here, so a new image cannot be left unbuilt and unscanned.

# "" (local: the builder's own cache), "read" (pull requests) or "write" (pushes to main).
# Only main writes, so that pull requests do not fill the repository's cache quota.
variable "GHA_CACHE" {
  default = ""
}

# The release and commit baked into the API image (L-059). A release build sets both. Any other
# build keeps the placeholder version; CI passes the commit it built.
variable "APP_VERSION" {
  default = "0.0.0-dev"
}

variable "APP_COMMIT" {
  default = ""
}

function "cache_from" {
  params = [scope]
  result = GHA_CACHE == "" ? [] : ["type=gha,scope=image-${scope}"]
}

function "cache_to" {
  params = [scope]
  result = GHA_CACHE == "write" ? ["type=gha,scope=image-${scope},mode=max"] : []
}

group "default" {
  targets = ["api", "web", "auth-edge", "keycloak", "demo-admin"]
}

target "api" {
  context    = "."
  dockerfile = "apps/api/Dockerfile"
  tags       = ["pm-api:ci"]
  # qpdf is installed from the package archive: a cached layer never receives a newer fix.
  no-cache-filter = ["runtime"]
  args = {
    APP_VERSION = APP_VERSION
    APP_COMMIT  = APP_COMMIT
  }
  cache-from = cache_from("api")
  cache-to   = cache_to("api")
}

target "web" {
  context    = "."
  dockerfile = "apps/web/Dockerfile"
  tags       = ["pm-web:ci"]
  # `apk upgrade` must run on every build: a cached layer never receives a newer fix.
  no-cache-filter = ["runtime"]
  # Public build-time values.
  args = {
    VITE_DEPLOYMENT_PROFILE = "demo"
  }
  cache-from = cache_from("web")
  cache-to   = cache_to("web")
}

target "auth-edge" {
  context    = "."
  dockerfile = "infra/render/auth-edge/Dockerfile"
  tags       = ["pm-auth-edge:ci"]
  # As for web: the stage that upgrades packages is never taken from the cache.
  no-cache-filter = ["runtime"]
  cache-from = cache_from("auth-edge")
  cache-to   = cache_to("auth-edge")
}

target "keycloak" {
  context    = "."
  dockerfile = "infra/render/keycloak/Dockerfile"
  tags       = ["pm-keycloak:ci"]
  # As for web: the stage that upgrades packages is never taken from the cache.
  no-cache-filter = ["os-fixes"]
  cache-from = cache_from("keycloak")
  cache-to   = cache_to("keycloak")
}

target "demo-admin" {
  context    = "."
  dockerfile = "infra/render/admin/Dockerfile"
  tags       = ["pm-demo-admin:ci"]
  no-cache-filter = ["os-fixes"]
  cache-from = cache_from("demo-admin")
  cache-to   = cache_to("demo-admin")
}
