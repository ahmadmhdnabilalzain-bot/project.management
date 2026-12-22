import { compileForm, type CompiledForm, type CompileOptions } from './compile.js';

export interface FormCompilerOptions extends CompileOptions {
  /** Compiled forms kept in memory. */
  readonly maxCached?: number;
}

/** A stored version of a definition with its lifecycle state (design §2.3). */
export interface FormVersion {
  readonly versionId: string;
  readonly state: 'draft' | 'published' | 'retired' | 'revoked';
  readonly definition: unknown;
}

export interface FormCompiler {
  /**
   * The compiled form of a version. A version that has left draft is immutable, so its id is
   * the whole cache key and it is built once. A draft changes under its id: never cached.
   */
  compile(version: FormVersion): CompiledForm;
}

const DEFAULT_MAX_CACHED = 200;

export function createFormCompiler(options: FormCompilerOptions = {}): FormCompiler {
  const maxCached = options.maxCached ?? DEFAULT_MAX_CACHED;
  // A Map iterates in insertion order, so the first key is the least recently used.
  const cache = new Map<string, CompiledForm>();
  return {
    compile({ versionId, state, definition }) {
      if (state === 'draft') return compileForm(definition, options);
      const compiled = cache.get(versionId) ?? compileForm(definition, options);
      cache.delete(versionId);
      cache.set(versionId, compiled);
      const oldest = cache.keys().next().value;
      if (cache.size > maxCached && oldest !== undefined) cache.delete(oldest);
      return compiled;
    },
  };
}
