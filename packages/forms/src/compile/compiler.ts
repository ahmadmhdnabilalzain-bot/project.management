import { compileForm, type CompiledForm, type CompileOptions } from './compile.js';

export interface FormCompilerOptions extends CompileOptions {
  /** Compiled forms kept in memory. */
  readonly maxCached?: number;
}

export interface FormCompiler {
  /**
   * The compiled form of a published version, built the first time only. Published versions
   * are immutable (design §2.3), so the version id is the whole cache key.
   */
  compile(versionId: string, definition: unknown): CompiledForm;
}

const DEFAULT_MAX_CACHED = 200;

export function createFormCompiler(options: FormCompilerOptions = {}): FormCompiler {
  const maxCached = options.maxCached ?? DEFAULT_MAX_CACHED;
  // A Map iterates in insertion order, so the first key is the least recently used.
  const cache = new Map<string, CompiledForm>();
  return {
    compile(versionId, definition) {
      const compiled = cache.get(versionId) ?? compileForm(definition, options);
      cache.delete(versionId);
      cache.set(versionId, compiled);
      const oldest = cache.keys().next().value;
      if (cache.size > maxCached && oldest !== undefined) cache.delete(oldest);
      return compiled;
    },
  };
}
