import type { Done } from "../models/methods.js";

/** Adapt existing error-first APIs while callers move to async handlers. */
export function completed(start: (done: Done) => void): Promise<void> {
  return new Promise((resolve, reject) =>
    start((error) => (error ? reject(error) : resolve())),
  );
}
export function resultOf<T>(
  start: (done: Done<T>) => void,
): Promise<T | undefined> {
  return new Promise((resolve, reject) =>
    start((error, result) => (error ? reject(error) : resolve(result))),
  );
}
