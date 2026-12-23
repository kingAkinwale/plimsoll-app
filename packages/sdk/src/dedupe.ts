/**
 * Merges concurrent identical asynchronous requests into one in-flight call.
 *
 * When several callers ask for the same key while a request is pending, they
 * all receive the same promise. Once the request settles (resolves or rejects)
 * the key is removed, so a later call fetches again.
 */
export class RequestDeduplicator {
  private readonly inflight = new Map<string, Promise<unknown>>();

  /** Run `fn` once for all concurrent callers with the same `key`. */
  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;

    const promise = new Promise<T>((resolve, reject) => {
      try {
        resolve(fn());
      } catch (err) {
        reject(err);
      }
    });
    this.inflight.set(key, promise);
    const cleanup = () => {
      if (this.inflight.get(key) === promise) this.inflight.delete(key);
    };
    promise.then(cleanup, cleanup);
    return promise;
  }

  /** Number of requests currently in flight. */
  get size(): number {
    return this.inflight.size;
  }

  /** Forget all in-flight keys. Pending promises still settle for their callers. */
  clear(): void {
    this.inflight.clear();
  }
}
