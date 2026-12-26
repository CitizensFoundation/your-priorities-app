export function voteValue(input: unknown) {
  if (typeof input !== "number" && typeof input !== "string") return null;
  const value = Number(input);
  return Number.isSafeInteger(value) && value !== 0 ? value : null;
}

export function voteDirection(value?: number) {
  if (!value) return undefined;
  return value > 0 ? 1 : -1;
}

export function voteDelta(previous: number | undefined, next: number) {
  return {
    up: Number(next > 0) - Number((previous ?? 0) > 0),
    down: Number(next < 0) - Number((previous ?? 0) < 0),
  };
}
