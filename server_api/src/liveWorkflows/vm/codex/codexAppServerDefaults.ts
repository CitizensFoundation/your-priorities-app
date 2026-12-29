export const CodexVersion = "0.180.0";

export const DefaultCodexAppServerArgs = [
  "app-server",
  "--disable",
  "shell_snapshot",
  "-c",
  'web_search="live"',
  "--listen",
  "stdio://",
] as const;
