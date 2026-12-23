/**
 * The passwords shipped with the local development stack (infra/docker, `.env.example`). They are
 * public: startup refuses them outside `local`, and the log does not blank them.
 */

export const DEV_DEFAULT_PASSWORDS: ReadonlySet<string> = new Set([
  'pm_app_dev',
  'pm_migrator_dev',
  'pm_relay_dev',
  'pm_timer_dev',
  'pm_auditor_dev',
  'pm_attachment_sweeper_dev',
  'postgres_dev',
]);

export const DEV_DEFAULT_STORAGE_SECRETS: ReadonlySet<string> = new Set([
  'minio_dev_password',
  'minio_api_dev_password',
  'minio_upload_dev_password',
  'minio_sweep_dev_password',
  'minio_document_dev_password',
  'minio_anchor_dev_password',
]);

export const DEV_DEFAULT_RENDERER_SECRETS: ReadonlySet<string> = new Set(['renderer_dev_only']);

export const DEV_DEFAULT_OIDC_SECRETS: ReadonlySet<string> = new Set(['pm-web-dev-client-secret']);

export const DEV_DEFAULT_SECRETS: ReadonlySet<string> = new Set([
  ...DEV_DEFAULT_PASSWORDS,
  ...DEV_DEFAULT_STORAGE_SECRETS,
  ...DEV_DEFAULT_OIDC_SECRETS,
  ...DEV_DEFAULT_RENDERER_SECRETS,
]);
