/**
 * The one Postgres image every integration test starts. It must carry the same
 * tag as the dev stack's `postgres` service in infra/docker/docker-compose.yml.
 * scripts/check_postgres_pin.py (make governance) compares the two and refuses
 * any other `postgres:<tag>` literal under apps/api/test, so harnesses import
 * this constant instead of pinning their own. Upgrade the dev stack, this
 * constant and the deployment targets together.
 */
export const POSTGRES_IMAGE = 'postgres:18.7-alpine';
