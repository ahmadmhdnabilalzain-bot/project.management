import { describe, expect, it } from 'vitest';
import {
  registerSensitiveEnvironment,
  removeRegisteredValues,
} from '../platform/redaction/registered-values.js';
import { toNotificationMail } from './notification-mail-config.js';

const full = {
  NOTIFICATION_MAIL_APP_URL: 'https://app.example.com',
  NOTIFICATION_MAIL_ISSUER: 'https://id.example.com/realms/pm',
  NOTIFICATION_MAIL_DIRECTORY_URL: 'http://keycloak:8080/',
  NOTIFICATION_MAIL_CLIENT_ID: 'pm-mail',
  NOTIFICATION_MAIL_CLIENT_SECRET: 'a-long-enough-value',
};

describe('the settings of notification mail', () => {
  it('is_off_without_the_address_of_the_application', () => {
    expect(toNotificationMail({}, true)).toEqual({ config: null, problem: null });
  });

  it('reads_the_realm_from_the_issuer_and_drops_a_trailing_slash', () => {
    expect(toNotificationMail(full, true).config).toMatchObject({
      appUrl: 'https://app.example.com',
      directory: { url: 'http://keycloak:8080', realm: 'pm' },
    });
  });

  it.each([
    'NOTIFICATION_MAIL_ISSUER',
    'NOTIFICATION_MAIL_DIRECTORY_URL',
    'NOTIFICATION_MAIL_CLIENT_ID',
    'NOTIFICATION_MAIL_CLIENT_SECRET',
  ] as const)('stays_off_and_names_%s_when_it_is_missing', (variable) => {
    const result = toNotificationMail({ ...full, [variable]: undefined }, true);
    expect(result).toMatchObject({ config: null, problem: { variable } });
  });

  it('refuses_a_client_value_too_short_to_be_removed_from_a_log', () => {
    const env = { ...full, NOTIFICATION_MAIL_CLIENT_SECRET: 'x' };
    expect(toNotificationMail(env, true).problem?.variable).toBe('NOTIFICATION_MAIL_CLIENT_SECRET');
  });

  it('is_among_the_values_taken_out_of_every_log_line', () => {
    registerSensitiveEnvironment({ NOTIFICATION_MAIL_CLIENT_SECRET: 'walnut-harbour-lantern' });
    expect(removeRegisteredValues('sent walnut-harbour-lantern', '[x]')).toBe('sent [x]');
  });

  it('stays_off_without_a_mail_server', () => {
    expect(toNotificationMail(full, false).problem?.variable).toBe('MAIL_SMTP_HOST');
  });

  it('refuses_an_issuer_that_names_no_realm', () => {
    const env = { ...full, NOTIFICATION_MAIL_ISSUER: 'https://id.example.com' };
    expect(toNotificationMail(env, true).problem?.variable).toBe('NOTIFICATION_MAIL_ISSUER');
  });
});
