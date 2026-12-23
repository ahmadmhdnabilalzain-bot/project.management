/** Where kept drafts live. IndexedDB in the browser: it survives a closed tab and a flat battery. */
export type DraftState = 'writing' | 'waiting' | 'refused';

export interface KeptDraft {
  readonly clientId: string;
  /** The person and the company (from the server's key answer). Never the key itself. */
  readonly owner: string;
  readonly projectId: string;
  /** Set on a photo: the draft it belongs to. */
  readonly draftId?: string;
  readonly state: DraftState;
  readonly problemCode: string | null;
  readonly updatedAt: number;
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly sealed: ArrayBuffer;
}

export interface DraftBackend {
  readonly all: () => Promise<readonly KeptDraft[]>;
  readonly put: (draft: KeptDraft) => Promise<void>;
  readonly delete: (clientId: string) => Promise<void>;
}

/** For tests, and for a browser that refuses a database: kept while the page lives. */
export function memoryBackend(): DraftBackend {
  const kept = new Map<string, KeptDraft>();
  return {
    all: () => Promise.resolve([...kept.values()]),
    put: (draft) => {
      kept.set(draft.clientId, draft);
      return Promise.resolve();
    },
    delete: (clientId) => {
      kept.delete(clientId);
      return Promise.resolve();
    },
  };
}

const DATABASE = 'pm.drafts';
const STORE = 'drafts';

const asPromise = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => {
      resolve(request.result);
    };
    request.onerror = () => {
      reject(request.error ?? new Error('The browser refused the store.'));
    };
  });

/** One database per origin, and an installation has one origin. */
export function indexedDbBackend(factory: IDBFactory = window.indexedDB): DraftBackend {
  let opened: Promise<IDBDatabase> | undefined;
  const database = () => {
    if (opened === undefined) {
      const request = factory.open(DATABASE, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE, { keyPath: 'clientId' });
      };
      opened = asPromise(request);
    }
    return opened;
  };
  const run = async <T>(
    mode: IDBTransactionMode,
    work: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const transaction = (await database()).transaction(STORE, mode, { durability: 'strict' });
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => {
        resolve();
      };
      transaction.onabort = () => {
        reject(transaction.error ?? new Error('The browser did not keep the draft.'));
      };
    });
    const result = await asPromise(work(transaction.objectStore(STORE)));
    // Written only once the transaction is complete: that is what survives a flat battery.
    await done;
    return result;
  };
  return {
    all: () => run('readonly', (store) => store.getAll() as IDBRequest<KeptDraft[]>),
    put: async (draft) => {
      await run('readwrite', (store) => store.put(draft));
    },
    delete: async (clientId) => {
      await run('readwrite', (store) => store.delete(clientId));
    },
  };
}
