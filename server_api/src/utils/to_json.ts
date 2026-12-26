interface Serializable {
  toJSON(): unknown;
}

function serializable(value: unknown): value is Serializable {
  return (
    value !== null &&
    typeof value === "object" &&
    "toJSON" in value &&
    typeof value.toJSON === "function"
  );
}

// Service loggers historically omit plain objects. The API also logs raw values.
export function modelToJson(value: unknown) {
  return serializable(value) ? value.toJSON() : null;
}

export default function toJson(value: unknown) {
  if (!value) return null;
  return serializable(value) ? value.toJSON() : value;
}
