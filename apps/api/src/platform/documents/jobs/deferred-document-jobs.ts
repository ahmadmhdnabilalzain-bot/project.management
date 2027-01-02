import type { ObjectStorage } from '../../storage/index.js';
import { rendererUnavailable } from '../renderer/errors.js';
import type { DocumentRenderer } from '../renderer/index.js';
import { CadError } from '../cad/dxf-converter.js';
import { ModelError } from '../model/ifc-converter.js';
import type { CanonicalCopyDependencies } from './canonical-copy.consumer.js';
import type { DxfConversionDependencies } from './dxf-conversion.consumer.js';
import type { ModelConversionDependencies } from './model-conversion.consumer.js';

/** All the document jobs may do with files: their storage identity allows no more. */
export type DocumentJobStorage = Pick<ObjectStorage, 'readBytes' | 'put'>;

export interface DeferredDocumentJobs {
  readonly storage: DocumentJobStorage;
  /** The largest upload that is read into memory. */
  readonly maxSourceBytes: number;
  /** Makes documents, once {@link bindRenderer} has been called. */
  readonly renderer: Pick<DocumentRenderer, 'render'>;
  bind(storage: DocumentJobStorage, maxSourceBytes: number): void;
  bindRenderer(renderer: Pick<DocumentRenderer, 'render'>): void;
  /** Makes the PDF of a drawing file, once {@link bindConverter} has been called. */
  readonly convert: DxfConversionDependencies['convert'];
  bindConverter(convert: DxfConversionDependencies['convert']): void;
  /** Makes the parts of a model, once {@link bindModelConverter} has been called. */
  readonly convertModel: ModelConversionDependencies['convertModel'];
  bindModelConverter(convert: ModelConversionDependencies['convertModel']): void;
}

/**
 * A stand-in for the worker's document storage, for consumers that are built before it exists (the
 * relay and the republish command build them and run none). Using it unbound fails the job, which
 * stays to be run once the settings are there.
 */
export function deferredDocumentJobs(): DeferredDocumentJobs {
  let bound: { storage: DocumentJobStorage; maxSourceBytes: number } | undefined;
  let boundRenderer: Pick<DocumentRenderer, 'render'> | undefined;
  const renderer: Pick<DocumentRenderer, 'render'> = {
    // A rendering that waits for its settings is retried, so the job stays.
    render: async (request) => {
      if (boundRenderer === undefined) {
        throw rendererUnavailable(
          'No renderer for the document jobs: set RENDERER_URL, RENDERER_USERNAME and ' +
            'RENDERER_PASSWORD for the worker.',
          { retryable: true },
        );
      }
      return boundRenderer.render(request);
    },
  };
  let boundConverter: DxfConversionDependencies['convert'] | undefined;
  const convert: DxfConversionDependencies['convert'] = async (bytes, signal) => {
    if (boundConverter === undefined) {
      // Retried like a stopped converter, so the job stays until the setting is there.
      throw new CadError('INTERRUPTED', {
        cause: new Error('No drawing converter: set DRAWING_CONVERSION_ENABLED for the worker.'),
      });
    }
    return boundConverter(bytes, signal);
  };
  let boundModelConverter: ModelConversionDependencies['convertModel'] | undefined;
  const convertModel: ModelConversionDependencies['convertModel'] = async (bytes, signal) => {
    if (boundModelConverter === undefined) {
      // Retried like a stopped converter, so the job stays until the setting is there.
      throw new ModelError('INTERRUPTED', {
        cause: new Error('No model converter: set MODEL_CONVERSION_ENABLED for the worker.'),
      });
    }
    return boundModelConverter(bytes, signal);
  };
  const target = () => {
    if (bound === undefined) {
      throw new Error(
        'No storage identity for the document jobs: set S3_DOCUMENT_ACCESS_KEY_ID and ' +
          'S3_DOCUMENT_SECRET_ACCESS_KEY for the worker.',
      );
    }
    return bound;
  };
  const storage: CanonicalCopyDependencies['storage'] = {
    readBytes: async (key, maxBytes, signal) => target().storage.readBytes(key, maxBytes, signal),
    put: async (input) => target().storage.put(input),
  };
  return {
    storage,
    renderer,
    bindRenderer: (held) => {
      boundRenderer = held;
    },
    convert,
    bindConverter: (held) => {
      boundConverter = held;
    },
    convertModel,
    bindModelConverter: (held) => {
      boundModelConverter = held;
    },
    get maxSourceBytes() {
      return target().maxSourceBytes;
    },
    bind: (held, maxSourceBytes) => {
      bound = { storage: held, maxSourceBytes };
    },
  };
}
