import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { keyStoreFile, OPENBAO_IMAGE, PROVISION_FILES } from './openbao.js';

/**
 * A store as an installation runs it: the shipped configuration, persistent storage, sealed until
 * three shares are given. Operated only through the commands of infra/key-store/README.md.
 */
const PORT = 8200;
const ADDRESS = `https://127.0.0.1:${String(PORT)}`;
const CA = '/openbao/tls/ca.crt';

export interface Certificates {
  readonly directory: string;
  readonly caFile: string;
  remove(): Promise<void>;
}

/** A private certificate authority and a server certificate, by the runbook's openssl commands. */
export async function makeCertificates(): Promise<Certificates> {
  const directory = await mkdtemp(join(tmpdir(), 'key-store-tls-'));
  const openssl = (...args: string[]): void => {
    execFileSync('openssl', args, { cwd: directory, stdio: 'pipe' });
  };
  const key = ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes'];
  openssl('req', '-x509', ...key, '-days', '2', '-subj', '/CN=key-store CA', '-keyout', 'ca.key',
    '-out', 'ca.crt'); // prettier-ignore
  openssl('req', '-x509', ...key, '-days', '2', '-subj', '/CN=key-store', '-CA', 'ca.crt',
    '-CAkey', 'ca.key', '-addext', 'subjectAltName=DNS:localhost,DNS:key-store,IP:127.0.0.1',
    '-addext', 'basicConstraints=CA:FALSE', '-keyout', 'tls.key', '-out', 'tls.crt'); // prettier-ignore
  return {
    directory,
    caFile: join(directory, 'ca.crt'),
    remove: () => rm(directory, { recursive: true, force: true }),
  };
}

export class KeyStoreNode {
  private constructor(
    private readonly container: StartedTestContainer,
    private readonly certificates: Certificates,
  ) {}

  static async start(certificates: Certificates): Promise<KeyStoreNode> {
    const tls = await Promise.all(
      ['ca.crt', 'tls.crt', 'tls.key'].map(async (name) => ({
        content: await readFile(join(certificates.directory, name)),
        target: `/openbao/tls/${name}`,
        mode: 0o444,
      })),
    );
    const container = await new GenericContainer(OPENBAO_IMAGE)
      .withCommand(['server'])
      .withUser('openbao')
      .withEnvironment({ SKIP_CHOWN: '1', HOME: '/tmp' })
      .withCopyFilesToContainer([
        ...PROVISION_FILES,
        { source: keyStoreFile('openbao.hcl'), target: '/openbao/config/openbao.hcl', mode: 0o644 },
      ])
      .withCopyContentToContainer(tls)
      .withExposedPorts(PORT)
      .withWaitStrategy(Wait.forLogMessage(/OpenBao server started/))
      .start();
    return new KeyStoreNode(container, certificates);
  }

  get url(): string {
    return `https://localhost:${String(this.container.getMappedPort(PORT))}`;
  }

  /** Runs a command in the store's container and returns what it printed. */
  async run(command: string[], token = ''): Promise<string> {
    const { exitCode, stdout, output } = await this.container.exec(command, {
      env: { BAO_ADDR: ADDRESS, BAO_CACERT: CA, BAO_TOKEN: token },
    });
    if (exitCode !== 0) {
      throw new Error(`${command.slice(0, 3).join(' ')} failed: ${output}`);
    }
    return stdout;
  }

  async initialise(): Promise<{ shares: string[]; rootToken: string }> {
    const reply = JSON.parse(
      await this.run([
        'bao', 'operator', 'init', '-key-shares=5', '-key-threshold=3', '-format=json',
      ]), // prettier-ignore
    ) as { unseal_keys_b64: string[]; root_token: string };
    return { shares: reply.unseal_keys_b64, rootToken: reply.root_token };
  }

  async unseal(shares: readonly string[]): Promise<void> {
    for (const share of shares.slice(0, 3)) {
      await this.run(['bao', 'operator', 'unseal', share]);
    }
    // A restored or restarted node takes a moment to become active.
    for (let attempt = 0; ; attempt += 1) {
      try {
        const status = await this.run(['bao', 'status', '-format=json']);
        if (status.includes('"is_self": true') || !status.includes('"ha_enabled": true')) return;
        const { ha_mode: mode } = JSON.parse(status) as { ha_mode?: string };
        if (mode === 'active') return;
      } catch (error) {
        if (attempt >= 60) throw error;
      }
      if (attempt >= 60) throw new Error('the store did not become active');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }

  async setOperatorPassword(rootToken: string, password: string): Promise<void> {
    await this.run(
      ['sh', '-c', 'printf %s "$1" | /openbao/pm/provision.sh operator', 'sh', password],
      rootToken,
    );
  }

  /** A new administrator token: the operator login, then three shares. */
  async generateRoot(password: string, shares: readonly string[]): Promise<string> {
    // As the runbook does: `bao login` keeps the token in memory, so no later command carries it.
    await this.run([
      'bao', 'login', '-no-print', '-method=userpass', 'username=pm-operator',
      `password=${password}`,
    ]); // prettier-ignore
    const generate = async (...args: string[]) =>
      JSON.parse(await this.run(['bao', 'operator', 'generate-root', '-format=json', ...args])) as {
        nonce: string;
        otp?: string;
        encoded_token?: string;
      };
    const { nonce, otp } = await generate('-init');
    let encoded = '';
    for (const share of shares.slice(0, 3)) {
      encoded = (await generate(`-nonce=${nonce}`, share)).encoded_token ?? '';
    }
    // As the runbook does: the encoded token on standard input, never beside the OTP in one command.
    // Decoding asks the server for the code's length, so it needs the login too.
    const decode = 'printf %s "$1" | bao operator generate-root -decode=- -otp="$2"';
    const decoded = await this.run(['sh', '-c', decode, 'sh', encoded, otp ?? '']);
    return decoded.trim();
  }

  async provision(rootToken: string): Promise<void> {
    await this.run(['/openbao/pm/provision.sh', 'setup'], rootToken);
  }

  /** Writes a fresh token of one policy to a file, as the runbook does. */
  async tokenFile(rootToken: string, policy: string, name: string): Promise<string> {
    const token = await this.run(['/openbao/pm/provision.sh', 'token', policy], rootToken);
    const file = join(this.certificates.directory, name);
    await writeFile(file, token);
    return file;
  }

  /** As the backup job does: the backup token on standard input, the snapshot on standard output. */
  async snapshot(backupToken: string): Promise<Buffer> {
    const command = 'printf %s "$1" | /openbao/pm/provision.sh snapshot > /tmp/store.snap';
    await this.run(['sh', '-c', command, 'sh', backupToken]);
    return Buffer.from(await this.run(['base64', '/tmp/store.snap']), 'base64');
  }

  async restoreSnapshot(snapshot: Buffer, rootToken: string): Promise<void> {
    await this.container.copyContentToContainer([
      { content: snapshot, target: '/tmp/restore.snap', mode: 0o444 },
    ]);
    await this.run(
      ['bao', 'operator', 'raft', 'snapshot', 'restore', '-force', '/tmp/restore.snap'],
      rootToken,
    );
    // The command returns before the snapshot is applied; the store then seals itself. A restart
    // in between would cut the restore short.
    await this.waitUntilSealed();
  }

  /** As after a reboot: the store comes back sealed. */
  async restart(): Promise<void> {
    await this.container.restart();
    await this.waitUntilSealed();
  }

  /** `bao status` exits 2 once the listener answers and the store is sealed. */
  private async waitUntilSealed(): Promise<void> {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const { exitCode } = await this.container.exec(['bao', 'status'], {
        env: { BAO_ADDR: ADDRESS, BAO_CACERT: CA },
      });
      if (exitCode === 2) return;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error('the store did not report sealed');
  }

  async stop(): Promise<void> {
    await this.container.stop();
  }
}
