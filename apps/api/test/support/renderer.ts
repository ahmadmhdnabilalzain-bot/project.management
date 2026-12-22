/**
 * Starts the render instance exactly as infra/renderer/compose.yaml describes it, so the tests
 * exercise the deployed flags and not a copy of them.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { parse } from 'yaml';

export const RENDERER_COMPOSE = fileURLToPath(
  new URL('../../../../infra/renderer/compose.yaml', import.meta.url),
);

export interface RendererService {
  readonly image: string;
  readonly read_only: boolean;
  readonly tmpfs: readonly string[];
  readonly cap_drop: readonly string[];
  readonly security_opt: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
}

/** `${NAME:-default}` as compose resolves it when the variable is unset. */
const withDefaults = (value: string): string => value.replace(/\$\{\w+:-([^}]*)\}/g, '$1');

export async function readRendererService(): Promise<RendererService> {
  const file = parse(await readFile(RENDERER_COMPOSE, 'utf8')) as {
    services: { renderer: RendererService };
  };
  const service = file.services.renderer;
  return {
    ...service,
    environment: Object.fromEntries(
      Object.entries(service.environment).map(([key, value]) => [key, withDefaults(value)]),
    ),
  };
}

/** Testcontainers has no option for a read-only root file system. */
class HardenedContainer extends GenericContainer {
  withReadOnlyRootFilesystem(): this {
    this.hostConfig.ReadonlyRootfs = true;
    return this;
  }
}

export interface RendererFixture {
  readonly url: URL;
  readonly username: string;
  readonly password: string;
  readonly container: StartedTestContainer;
  stop(): Promise<void>;
}

const LOG_LINES_KEPT = 60;

/**
 * Testcontainers removes a container that never became healthy, and its log with it. The log
 * is collected while it starts, so that a failure in CI says why.
 */
export async function startKeepingLog(
  builder: GenericContainer,
  user: string | undefined,
): Promise<StartedTestContainer> {
  const lines: string[] = [];
  builder.withLogConsumer((stream) => {
    const keep = (chunk: Buffer | string): void => {
      lines.push(String(chunk).trimEnd());
      if (lines.length > LOG_LINES_KEPT) lines.shift();
    };
    stream.on('data', keep);
    stream.on('err', keep);
  });
  try {
    return await builder.start();
  } catch (error) {
    const log = lines.join('\n') || '(the container wrote nothing)';
    throw new Error(`renderer did not start (user ${user ?? 'of the image'}). Its log:\n${log}`, {
      cause: error,
    });
  }
}

export interface RendererOverrides {
  /** Runs as this `uid:gid`, as OpenShift's restricted profile would. */
  readonly user?: string;
  /** Replaces the compose environment, for the control runs that prove a test can fail. */
  readonly environment?: Readonly<Record<string, string>>;
  /** Replaces the compose mounts, for a control run that needs the image's own fonts. */
  readonly tmpfs?: readonly string[];
  /** Host ports the container may reach, for the outbound-request tests. */
  readonly hostPorts?: boolean;
}

export async function startRenderer(overrides: RendererOverrides = {}): Promise<RendererFixture> {
  const service = await readRendererService();
  const environment = overrides.environment ?? service.environment;
  const builder = new HardenedContainer(service.image)
    .withReadOnlyRootFilesystem()
    .withTmpFs(
      Object.fromEntries(
        (overrides.tmpfs ?? service.tmpfs).map((entry) => {
          const [path = '', options = ''] = entry.split(':');
          return [path, options];
        }),
      ),
    )
    .withDroppedCapabilities(...service.cap_drop)
    .withSecurityOpt(...service.security_opt)
    .withEnvironment({ ...environment })
    .withExposedPorts(3000)
    .withStartupTimeout(120_000)
    .withWaitStrategy(Wait.forHttp('/health', 3000));
  if (overrides.user !== undefined) builder.withUser(overrides.user);
  const container = await startKeepingLog(builder, overrides.user);
  return {
    url: new URL(`http://${container.getHost()}:${container.getMappedPort(3000)}/`),
    username: environment['GOTENBERG_API_BASIC_AUTH_USERNAME'] ?? '',
    password: environment['GOTENBERG_API_BASIC_AUTH_PASSWORD'] ?? '',
    container,
    stop: async () => {
      await container.stop();
    },
  };
}
