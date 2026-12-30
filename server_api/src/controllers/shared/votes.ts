export function voteValue(input: unknown) {
  if (typeof input !== "number" && typeof input !== "string") return null;
  const value = Number(input);
  return Number.isSafeInteger(value) && value !== 0 ? value : null;
}

export function voteDirection(value?: number) {
  if (!value) return undefined;
  return value > 0 ? 1 : -1;
}

// Session selections and write acknowledgments use the same three states.
// Keep legacy magnitudes in the database for reporting.
export function serializeEndorsement<T extends { value: number }>(vote: {
  toJSON(): T;
}) {
  const row = vote.toJSON();
  return { ...row, value: Math.sign(row.value) };
}

export function voteDelta(previous: number | undefined, next: number) {
  return {
    up: Number(next > 0) - Number((previous ?? 0) > 0),
    down: Number(next < 0) - Number((previous ?? 0) < 0),
  };
}
