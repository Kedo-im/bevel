import type { Chunk } from './chunk.ts';

export interface Hit {
  chunk: Chunk;
  score: number;
  /** How close in meaning, -1 to 1, when vectors were used. */
  similarity?: number;
}

/** What answering needs from the knowledge store. `Library` (library.ts) implements it. */
export interface SearchIndex {
  readonly hasVectors: boolean;
  readonly size: number;
  search(query: string, queryVector: ArrayLike<number> | null, k: number): Hit[];
}
