/**
 * One IFC file to the parts of a model (`apps/api/model-converter`), in a process of its own for
 * each file: no environment to speak of, a limit on memory, output and time, and only its own
 * files, without a connection or another program (`platform/process/confine`).
 */
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelManifestSchema, type ModelManifest } from '@pm/contracts';
import { confined, programFolder } from '../../process/confine.js';
import { HelperFileError, readHelperFile } from '../../process/helper-file.js';
import { withFolder } from '../overlay/workspace.js';

export const MODEL_FAILURES = [
  'SOURCE_UNREADABLE',
  'NOTHING_TO_DRAW',
  'TOO_LARGE',
  'TIME_LIMIT',
  'INTERRUPTED',
  'FAILED',
] as const;
export type ModelFailure = (typeof MODEL_FAILURES)[number];

export class ModelError extends Error {
  constructor(
    readonly code: ModelFailure,
    options?: ErrorOptions,
  ) {
    super(`The model could not be converted: ${code}`, options);
    this.name = 'ModelError';
  }
}

export interface ConvertedModel {
  readonly manifest: ModelManifest;
  /** One GLB for each entry of the manifest, in its order. */
  readonly parts: readonly Uint8Array[];
}

export interface IfcConverterOptions {
  readonly nodePath?: string;
  readonly scriptPath?: string;
  readonly prlimitPath?: string;
  readonly timeoutMs?: number;
  /** Address space: WebAssembly and V8 reserve far more than they use. */
  readonly maxAddressBytes?: number;
  /**
   * Writable private memory, enforced by the kernel. It is what keeps the converter, and with it the
   * worker, inside the worker's memory limit; the measured figures are in the converter's README.
   */
  readonly maxDataBytes?: number;
  readonly maxFileBytes?: number;
  /** All parts together: they are held in memory until they are stored. */
  readonly maxTotalBytes?: number;
  readonly maxElements?: number;
  readonly maxTriangles?: number;
  readonly partTriangles?: number;
}

const SCRIPT = fileURLToPath(
  new URL('../../../../model-converter/convert_ifc.mjs', import.meta.url),
);
const MAX_MANIFEST_BYTES = 1024 * 1024;
/** What the script exits with when the file is the reason. */
const REFUSALS: Readonly<Record<number, ModelFailure>> = {
  2: 'SOURCE_UNREADABLE',
  3: 'NOTHING_TO_DRAW',
  4: 'TOO_LARGE',
};

interface Exit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
}

function failureOf({ code, signal }: Exit): ModelFailure {
  if (signal === 'SIGXCPU') return 'TIME_LIMIT';
  if (signal === 'SIGKILL' || signal === 'SIGXFSZ' || signal === 'SIGABRT') return 'TOO_LARGE';
  // V8 ends this way when it is out of memory.
  if (signal === 'SIGTRAP') return 'TOO_LARGE';
  // Stopped from outside, as at a shutdown: nothing is wrong with the file.
  if (signal === 'SIGTERM' || signal === 'SIGINT') return 'INTERRUPTED';
  return REFUSALS[code ?? -1] ?? 'FAILED';
}

function run(command: string, args: string[], cwd: string, stop: AbortSignal): Promise<Exit> {
  const child = spawn(command, args, {
    cwd,
    env: { HOME: cwd },
    // Nothing the program prints is kept: it could quote the file.
    stdio: 'ignore',
    signal: stop,
    killSignal: 'SIGKILL',
  });
  return new Promise((resolve, reject) => {
    let failure: Error | undefined;
    child.on('error', (error) => {
      failure = error;
    });
    child.on('close', (code, signal) => {
      // An abort is reported as an error too; the caller reads it from its own signal.
      if (failure !== undefined && !stop.aborted) reject(failure);
      else resolve({ code, signal });
    });
  });
}

async function taken(folder: string, name: string, maxBytes: number): Promise<Buffer> {
  return readHelperFile(join(folder, name), maxBytes).catch((cause: unknown) => {
    const isLarge = cause instanceof HelperFileError && cause.tooLarge;
    throw new ModelError(isLarge ? 'TOO_LARGE' : 'FAILED', { cause });
  });
}

/**
 * The converter reads an upload, so what it wrote is not trusted: the parts are read against one
 * budget, and each must be as long as the manifest says.
 */
async function readResult(
  folder: string,
  { maxFileBytes, maxTotalBytes }: { maxFileBytes: number; maxTotalBytes: number },
): Promise<ConvertedModel> {
  const text = (await taken(folder, 'manifest.json', MAX_MANIFEST_BYTES)).toString('utf8');
  const parsed = modelManifestSchema.safeParse(JSON.parse(text));
  if (!parsed.success) throw new ModelError('FAILED', { cause: parsed.error });
  const parts: Uint8Array[] = [];
  let remaining = maxTotalBytes;
  for (const [index, { bytes }] of parsed.data.parts.entries()) {
    if (bytes > remaining) throw new ModelError('TOO_LARGE');
    const name = `part-${String(index)}.glb`;
    const part = await taken(folder, name, Math.min(maxFileBytes, bytes));
    if (part.length !== bytes) throw new ModelError('FAILED');
    remaining -= bytes;
    parts.push(part);
  }
  return { manifest: parsed.data, parts };
}

export function createIfcConverter({
  nodePath = process.execPath,
  scriptPath = SCRIPT,
  prlimitPath = '/usr/bin/prlimit',
  timeoutMs = 10 * 60_000,
  maxAddressBytes = 4 * 1024 * 1024 * 1024,
  maxDataBytes = 1280 * 1024 * 1024,
  maxFileBytes = 128 * 1024 * 1024,
  maxTotalBytes = 128 * 1024 * 1024,
  maxElements = 120_000,
  maxTriangles = 1_500_000,
  partTriangles = 250_000,
}: IfcConverterOptions = {}) {
  /** The parser, which the script imports: it is read, so it must be named. */
  const parser = dirname(createRequire(import.meta.url).resolve('web-ifc'));
  return async function convert(source: Uint8Array, signal?: AbortSignal): Promise<ConvertedModel> {
    signal?.throwIfAborted();
    return withFolder(async (folder) => {
      await writeFile(join(folder, 'in.ifc'), source);
      const deadline = AbortSignal.timeout(timeoutMs);
      const stop = signal === undefined ? deadline : AbortSignal.any([signal, deadline]);
      const node = confined(
        nodePath,
        [
          '--disable-wasm-trap-handler',
          '--max-old-space-size=2048',
          scriptPath,
          'in.ifc',
          '.',
          String(maxElements),
          String(maxTriangles),
          String(partTriangles),
        ],
        { read: [programFolder(nodePath), dirname(scriptPath), parser], write: [folder] },
      );
      const args = [
        `--as=${String(maxAddressBytes)}`,
        `--data=${String(maxDataBytes)}`,
        `--fsize=${String(maxFileBytes)}`,
        // Node's own threads collect memory beside the one that works.
        `--cpu=${String(Math.ceil(timeoutMs / 1000) * 2)}`,
        '--',
        node.command,
        ...node.args,
      ];
      const exit = await run(prlimitPath, args, folder, stop).catch((cause: unknown) => {
        throw new ModelError('FAILED', { cause });
      });
      signal?.throwIfAborted();
      if (deadline.aborted) throw new ModelError('TIME_LIMIT');
      if (exit.code !== 0) {
        const ended = `the converter ended with ${String(exit.signal ?? exit.code)}`;
        throw new ModelError(failureOf(exit), { cause: new Error(ended) });
      }
      return readResult(folder, { maxFileBytes, maxTotalBytes });
    });
  };
}
