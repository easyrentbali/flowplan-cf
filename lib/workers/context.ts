import { AsyncLocalStorage } from 'node:async_hooks';
import type { DatabaseSync } from 'node:sqlite';

export type WorkerSqlContext = {
  connection: DatabaseSync;
  transaction<T>(callback: () => Promise<T>): Promise<T>;
  read?<T>(callback: () => T): Promise<T>;
  uploads: {
    get(key: string, options?: unknown): Promise<any>;
    head(key: string): Promise<any>;
    put(key: string, value: any, options?: unknown): Promise<any>;
  };
  after: (() => Promise<unknown>)[];
  ended: boolean;
  error?: unknown;
};
const holder = globalThis as unknown as { flowplanWorkerContext?: AsyncLocalStorage<WorkerSqlContext>; flowplanWorkerInvalidate?: () => void };
export const registerWorkerInvalidator = (callback: () => void) => { holder.flowplanWorkerInvalidate = callback; };
export const invalidateWorkerCaches = () => holder.flowplanWorkerInvalidate?.();
export const workerContexts = holder.flowplanWorkerContext ??= new AsyncLocalStorage<WorkerSqlContext>();
export function workerContext() {
  const current = workerContexts.getStore();
  if (current?.ended) throw new Error('Native request database scope has ended. Dispatch background writes through a durable event.');
  return current;
}

