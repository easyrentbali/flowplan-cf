import { AsyncLocalStorage } from 'node:async_hooks';

type Active = { owner: NativeTransactions; ended: boolean };
const active = new AsyncLocalStorage<Active>();

// SQL writers are serialized; remote provider calls and response streams do
// not hold a native storage transaction. A callback is invoked exactly once.
// Only its outermost native transaction commits the D1 row-image journal.
export class NativeTransactions {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private storage: { transaction<T>(callback: () => Promise<T>): Promise<T> }, private commit: () => Promise<unknown>) {}
  private inside() { const scope = active.getStore();return scope?.owner === this && !scope.ended; }
  async read<T>(callback: () => T): Promise<T> {
    if (this.inside()) return callback();
    while (true) {
      const pending = this.tail;await pending.catch(() => undefined);
      if (pending === this.tail) return callback();
    }
  }
  transaction<T>(callback: () => Promise<T>): Promise<T> {
    if (this.inside()) return this.storage.transaction(callback);
    const run = () => this.storage.transaction(async () => {
      const scope = { owner: this, ended: false };
      try { return await active.run(scope, async () => { const value = await callback();await this.commit();return value; }); }
      finally { scope.ended = true; }
    });
    const result = this.tail.then(run, run);this.tail = result.catch(() => undefined);return result;
  }
}
