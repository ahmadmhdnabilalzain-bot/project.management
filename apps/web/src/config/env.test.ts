import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from './env';

const valid = {
  VITE_OIDC_AUTHORITY: 'https://id.example.com/realms/pm',
  VITE_OIDC_CLIENT_ID: 'pm-web',
  VITE_API_BASE_PATH: '/api/',
  VITE_DEPLOYMENT_PROFILE: 'local',
};

describe('loadConfig', () => {
  it('parses_valid_values_and_trims_the_api_base_path', () => {
    expect(loadConfig(valid, { isDevelopment: false })).toEqual({
      oidcAuthority: 'https://id.example.com/realms/pm',
      oidcClientId: 'pm-web',
      apiBasePath: '/api',
      deploymentProfile: 'local',
    });
  });

  it('fails_fast_in_production_naming_every_missing_key', () => {
    const attempt = () => loadConfig({}, { isDevelopment: false });
    expect(attempt).toThrow(ConfigError);
    expect(attempt).toThrow(/VITE_OIDC_AUTHORITY/);
    expect(attempt).toThrow(/VITE_OIDC_CLIENT_ID/);
    expect(attempt).toThrow(/VITE_API_BASE_PATH/);
  });

  it('rejects_an_authority_that_is_not_a_url', () => {
    expect(() =>
      loadConfig({ ...valid, VITE_OIDC_AUTHORITY: 'keycloak' }, { isDevelopment: false }),
    ).toThrow(/VITE_OIDC_AUTHORITY/);
  });

  it('rejects_an_api_base_path_that_is_not_a_path', () => {
    expect(() =>
      loadConfig(
        { ...valid, VITE_API_BASE_PATH: 'https://evil.example' },
        { isDevelopment: false },
      ),
    ).toThrow(/VITE_API_BASE_PATH/);
  });

  it('uses_the_local_stack_defaults_in_development_only', () => {
    expect(loadConfig({}, { isDevelopment: true })).toEqual({
      oidcAuthority: 'http://127.0.0.1:8080/realms/pm-dev',
      oidcClientId: 'pm-web',
      apiBasePath: '/api',
      deploymentProfile: 'local',
    });
  });

  it('lets_explicit_values_override_the_development_defaults', () => {
    const config = loadConfig(
      { VITE_OIDC_CLIENT_ID: 'other', VITE_API_BASE_PATH: '' },
      { isDevelopment: true },
    );
    expect(config.oidcClientId).toBe('other');
    expect(config.apiBasePath).toBe('/api');
  });

  it('still_rejects_invalid_explicit_values_in_development', () => {
    expect(() => loadConfig({ VITE_OIDC_AUTHORITY: 'nope' }, { isDevelopment: true })).toThrow(
      ConfigError,
    );
  });

  it.each(['local', 'demo', 'production'] as const)(
    'accepts_the_deployment_profile_%s',
    (profile) => {
      const config = loadConfig(
        { ...valid, VITE_DEPLOYMENT_PROFILE: profile },
        { isDevelopment: false },
      );
      expect(config.deploymentProfile).toBe(profile);
    },
  );

  it('fails_closed_in_production_when_the_deployment_profile_is_missing', () => {
    const { VITE_DEPLOYMENT_PROFILE: _omitted, ...withoutProfile } = valid;
    const attempt = () => loadConfig(withoutProfile, { isDevelopment: false });
    expect(attempt).toThrow(ConfigError);
    expect(attempt).toThrow(/VITE_DEPLOYMENT_PROFILE/);
  });

  it('fails_closed_in_production_when_the_deployment_profile_is_blank', () => {
    const attempt = () =>
      loadConfig({ ...valid, VITE_DEPLOYMENT_PROFILE: '' }, { isDevelopment: false });
    expect(attempt).toThrow(/VITE_DEPLOYMENT_PROFILE/);
  });

  it('defaults_the_deployment_profile_to_local_in_development_only', () => {
    const { VITE_DEPLOYMENT_PROFILE: _omitted, ...withoutProfile } = valid;
    expect(loadConfig(withoutProfile, { isDevelopment: true }).deploymentProfile).toBe('local');
  });

  it.each(['staging', 'Demo', ''])('rejects_the_deployment_profile_%j', (profile) => {
    const attempt = () =>
      loadConfig({ ...valid, VITE_DEPLOYMENT_PROFILE: profile }, { isDevelopment: false });
    expect(attempt).toThrow(ConfigError);
    expect(attempt).toThrow(/VITE_DEPLOYMENT_PROFILE/);
  });
});
