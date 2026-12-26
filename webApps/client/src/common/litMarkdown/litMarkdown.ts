import { html } from "lit";
import { Directive, directive } from "lit/directive.js";
import { unsafeHTML } from "lit/directives/unsafe-html.js";
import type { YpBaseElement } from "../yp-base-element.js";
import { formatMarkdown } from "./formatMarkdown.js";

type Options = typeof MarkdownDirective.defaultOptions;

export class MarkdownDirective extends Directive {
  static readonly defaultOptions = {
    includeImages: false,
    includeCodeBlockClassNames: false,
    handleJsonBlocks: false,
    targetElement: undefined as YpBaseElement | undefined,
    /** @deprecated Markdown is rendered synchronously. */
    loadingHTML: "",
    /** @deprecated All output is sanitized, including streamed reports. */
    skipSanitization: false,
  };

  private jsonStart?: number;
  private jsonContent?: string;
  private jsonComplete = false;

  handleJsonBlocks(markdown: string, target: YpBaseElement) {
    const start = /\x60{3}json\b/i.exec(markdown);
    if (!start) {
      if (this.jsonStart !== undefined && !this.jsonComplete) target.fire("jsonLoadingEnd");
      this.jsonStart = this.jsonContent = undefined;
      this.jsonComplete = false;
      return markdown;
    }

    // The caller supplies the whole message so far, including earlier text.
    const from = start.index + start[0].length;
    const end = markdown.indexOf("\x60\x60\x60", from);
    const complete = end >= 0;
    const jsonContent = markdown.slice(from, complete ? end : undefined).trim();
    if (this.jsonStart !== start.index || (this.jsonComplete && !complete)) {
      this.jsonStart = start.index;
      this.jsonComplete = false;
      this.jsonContent = undefined;
      target.fire("jsonLoadingStart");
    }
    if (jsonContent !== this.jsonContent || complete !== this.jsonComplete) {
      this.jsonContent = jsonContent;
      this.jsonComplete = complete;
      target.fire(complete ? "jsonLoadingEnd" : "jsonPartialContent", { jsonContent });
    }
    return markdown.slice(0, start.index) + (complete ? markdown.slice(end + 3) : "");
  }

  render(rawMarkdown: string, options?: Partial<Options>) {
    const settings = { ...MarkdownDirective.defaultOptions, ...options };
    const text = settings.handleJsonBlocks && settings.targetElement
      ? this.handleJsonBlocks(rawMarkdown || "", settings.targetElement) : rawMarkdown || "";
    // Marked handles incomplete Markdown fences in a streamed response.
    const content = formatMarkdown(text, settings);
    return html`
      <style>
        .ypMarkdown { overflow-wrap: anywhere; }
        .ypMarkdown table {
          width: 100%;
          border-collapse: collapse;
          margin-block: 1rem;
          background: var(--md-sys-color-primary-container);
          color: var(--md-sys-color-on-primary-container);
        }
        .ypMarkdown img { width: 200px; max-width: 100%; height: auto; }
        .ypMarkdown ol, .ypMarkdown ul { margin-block: 0.5rem; padding-inline-start: 1.5rem; }
        .ypMarkdown th, .ypMarkdown td { padding: 0.5rem; text-align: start; vertical-align: top; }
        .ypMarkdown p { margin-block: 0.5rem; }
        .ypMarkdown pre { white-space: pre-wrap; }
        .ypMarkdown a { color: var(--md-sys-color-primary); font-weight: bold; }
      </style>
      <div class="ypMarkdown">${unsafeHTML(content)}</div>
    `;
  }
}

export const resolveMarkdown = directive(MarkdownDirective);
