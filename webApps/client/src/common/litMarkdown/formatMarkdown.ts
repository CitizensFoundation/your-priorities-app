import { Marked } from "marked";
import { sanitizeContent } from "../sanitizeContent.js";

const parser = new Marked({ gfm: true });

interface MarkdownOptions {
  breaks?: boolean;
  includeImages?: boolean;
  includeCodeBlockClassNames?: boolean;
}

export function formatMarkdown(source: string, options: MarkdownOptions = {}): string {
  const html = parser.parse(source, { async: false, breaks: !!options.breaks });
  return sanitizeContent(html, options);
}
