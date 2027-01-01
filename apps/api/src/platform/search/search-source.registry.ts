import { Injectable, Module } from '@nestjs/common';
import type { SearchKind } from '@pm/contracts';
import type { SearchSource } from './search-source.js';

/** The kinds of record search reads. A module registers its own at start-up. */
@Injectable()
export class SearchSourceRegistry {
  private readonly entries = new Map<SearchKind, SearchSource>();

  register(source: SearchSource): void {
    if (this.entries.has(source.kind)) {
      throw new Error(`A search source for "${source.kind}" is already registered.`);
    }
    this.entries.set(source.kind, source);
  }

  all(): readonly SearchSource[] {
    return [...this.entries.values()];
  }
}

/** Imported by every module that registers a source, and by search: one registry for all. */
@Module({ providers: [SearchSourceRegistry], exports: [SearchSourceRegistry] })
export class SearchSourcesModule {}
