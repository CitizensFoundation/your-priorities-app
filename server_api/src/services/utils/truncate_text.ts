export default function truncate(
  input: string | null | undefined,
  length?: number,
  killwords?: boolean,
  end?: string | null,
) {
  if (!input) return "";
  const limit = length || 255;
  if (input.length <= limit) return input;
  const boundary = killwords ? limit : input.lastIndexOf(" ", limit);
  return (
    input.substring(0, boundary === -1 ? limit : boundary) + (end ?? "...")
  );
}
