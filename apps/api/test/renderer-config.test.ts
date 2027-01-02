/**
 * The hardening of the render instance is a list of flags that a refactor could silently drop
 * one of (ADR-0017 D1). This asserts the whole set, and that no flag that weakens it is set.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { DEFAULT_RENDER_LIMITS } from '../src/platform/documents/renderer/index.js';
import { readRendererService } from './support/renderer.js';

const REQUIRED_FLAGS = {
  CHROMIUM_ALLOW_LIST: '^file:///tmp/',
  CHROMIUM_DENY_PRIVATE_IPS: 'true',
  CHROMIUM_DENY_PUBLIC_IPS: 'true',
  PDF_DENY_PRIVATE_IPS: 'true',
  PDF_DENY_PUBLIC_IPS: 'true',
  CHROMIUM_DISABLE_JAVASCRIPT: 'true',
  API_DISABLE_DOWNLOAD_FROM: 'true',
  WEBHOOK_DISABLE: 'true',
  LIBREOFFICE_DISABLE_ROUTES: 'true',
  API_ENABLE_BASIC_AUTH: 'true',
  API_TIMEOUT: '60s',
  API_BODY_LIMIT: '100MB',
  CHROMIUM_MAX_QUEUE_SIZE: '20',
  CHROMIUM_MAX_CONCURRENCY: '3',
  CHROMIUM_MAX_MEMORY: '800MB',
  CHROMIUM_RESTART_AFTER: '100',
  CHROMIUM_AUTO_START: 'true',
};

/** Each gives up a protection, or widens what the page may reach. */
const FORBIDDEN_FLAGS = [
  'CHROMIUM_PROXY_SERVER',
  'CHROMIUM_HOST_RESOLVER_RULES',
  'CHROMIUM_SHARED_BROWSER_CONTEXT',
  'CHROMIUM_DISABLE_WEB_SECURITY',
  'CHROMIUM_ALLOW_FILE_ACCESS_FROM_FILES',
  'CHROMIUM_IGNORE_CERTIFICATE_ERRORS',
  'CHROMIUM_DENY_LIST',
  'CHROMIUM_DEBUG_PROTOCOL',
  'API_ENABLE_DEBUG_ROUTE',
];

describe('render instance configuration', () => {
  it('sets_every_hardening_flag', async () => {
    const { environment } = await readRendererService();
    expect(environment).toMatchObject(REQUIRED_FLAGS);
  });

  it('sets_no_flag_that_weakens_it', async () => {
    const { environment } = await readRendererService();
    expect(Object.keys(environment).filter((key) => FORBIDDEN_FLAGS.includes(key))).toEqual([]);
  });

  it('runs_read_only_without_capabilities_from_a_pinned_digest', async () => {
    const service = await readRendererService();
    expect(service).toMatchObject({
      read_only: true,
      cap_drop: ['ALL'],
      security_opt: ['no-new-privileges:true'],
    });
    expect(service.image).toMatch(/^gotenberg\/gotenberg:[\d.]+@sha256:[0-9a-f]{64}$/);
  });

  // A folder covered in one and not in the other would let a face of the image into a document.
  it('covers_the_same_font_folders_in_the_chart_as_here', async () => {
    const { tmpfs } = await readRendererService();
    const covered = tmpfs
      .map((entry) => entry.split(':')[0] ?? '')
      .filter((path) => path.startsWith('/usr/share/fonts/'))
      .map((path) => path.replace('/usr/share/fonts/', ''));
    const chart = await readFile(
      fileURLToPath(
        new URL('../../../infra/helm/pm-platform/templates/renderer.yaml', import.meta.url),
      ),
      'utf8',
    );
    const list = /range \$index, \$path := list ((?:"[^"]+" ?)+)/.exec(chart)?.[1] ?? '';
    expect([...list.matchAll(/"([^"]+)"/g)].map((match) => match[1])).toEqual(covered);
  });

  it('gives_every_user_a_writable_home', async () => {
    const { environment, tmpfs } = await readRendererService();
    expect(tmpfs.map((entry) => entry.split(':')[0])).toContain(environment['HOME']);
  });

  it('matches_the_concurrency_the_adapter_assumes', async () => {
    const { environment } = await readRendererService();
    expect(Number(environment['CHROMIUM_MAX_CONCURRENCY'])).toBe(DEFAULT_RENDER_LIMITS.concurrency);
    expect(Number(environment['CHROMIUM_MAX_QUEUE_SIZE'])).toBe(DEFAULT_RENDER_LIMITS.queued);
  });

  // The demo host runs the image as published, so its flags are written out in the blueprint.
  it('gives_the_demo_host_the_same_image_and_flags', async () => {
    const path = fileURLToPath(new URL('../../../render.yaml', import.meta.url));
    interface Service {
      name: string;
      image?: { url: string };
      envVars: { key: string; value?: string; generateValue?: boolean }[];
    }
    const blueprint = parse(await readFile(path, 'utf8')) as {
      projects: { environments: { services: Service[] }[] }[];
    };
    const demo = blueprint.projects
      .flatMap((project) => project.environments.flatMap((environment) => environment.services))
      .find((service) => service.name === 'pm-demo-renderer');
    const { image, environment } = await readRendererService();
    // The login is the host's own: a name, and a password it generates.
    const { GOTENBERG_API_BASIC_AUTH_USERNAME, GOTENBERG_API_BASIC_AUTH_PASSWORD, ...flags } =
      environment;
    expect(GOTENBERG_API_BASIC_AUTH_USERNAME).toBeDefined();
    expect(GOTENBERG_API_BASIC_AUTH_PASSWORD).toBeDefined();
    expect(demo?.image?.url).toBe(image);
    expect(
      Object.fromEntries(
        (demo?.envVars ?? [])
          .filter(({ key }) => !key.startsWith('GOTENBERG_API_BASIC_AUTH_'))
          .map(({ key, value }) => [key, value]),
      ),
      // HOME is the image's own user's here; compose sets it because it runs any user.
    ).toEqual(Object.fromEntries(Object.entries(flags).filter(([key]) => key !== 'HOME')));
  });

  it('is_the_service_the_dev_stack_runs', async () => {
    const path = fileURLToPath(
      new URL('../../../infra/docker/docker-compose.yml', import.meta.url),
    );
    const stack = parse(await readFile(path, 'utf8')) as {
      services: { gotenberg: { extends?: { file: string; service: string }; image?: string } };
    };
    expect(stack.services.gotenberg.extends).toEqual({
      file: '../renderer/compose.yaml',
      service: 'renderer',
    });
    expect(stack.services.gotenberg.image).toBeUndefined();
  });
});
