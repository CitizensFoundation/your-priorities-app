import { html, type PropertyValues } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { AnalyzerElement, styles } from "../elements";
import { Eyebrow } from "./bits";
import { shortLabel } from "./DataTable";
import { GLOSSARY_GROUPS, GLOSSARY_TERMS, termAnchor, type GlossaryField } from "../glossary";

function matches(q: string, ...parts: Array<string | undefined>): boolean {
  return parts.some((p) => p && p.toLowerCase().includes(q));
}

function FieldEntry({ f, idPrefix }: { f: GlossaryField; idPrefix: string }) {
  const tableName = shortLabel(f.key);
  const names = [
    tableName !== f.key ? `Table: ${tableName}` : null,
    `Field: ${f.key}`,
    f.header && f.header.trim() !== f.key ? `Sheet column: ${f.header}` : null,
  ].filter(Boolean);
  return html`<div
    id=${`${idPrefix}field-${f.key}`}
    style=${styles({ padding: "14px 0", borderBottom: "1px solid var(--border-hair)", scrollMarginTop: 12 })}
  >
    <div
      style=${styles({ fontFamily: "var(--font-sans)", fontSize: 15, fontWeight: 600, color: "var(--fg-1)" })}
    >
      ${f.label}
    </div>
    <div
      style=${styles({ fontFamily: "var(--font-mono)", fontSize: 11, color: "var(--fg-3)", marginTop: 3, lineHeight: 1.5 })}
    >
      ${names.join("  ·  ")}
    </div>
    <div
      style=${styles({ fontFamily: "var(--font-serif)", fontSize: 15, lineHeight: 1.55, color: "var(--fg-2)", marginTop: 6, maxWidth: "70ch" })}
    >
      ${f.meaning}
    </div>
    ${
      f.values
        ? html`<div
            style=${styles({ fontFamily: "var(--font-sans)", fontSize: 12.5, lineHeight: 1.5, color: "var(--fg-3)", marginTop: 6, maxWidth: "80ch" })}
          >
            <span style=${styles({ fontWeight: 600, color: "var(--fg-2)" })}>Values: </span>${f.values}
          </div>`
        : null
    }
  </div>`;
}

// Scroll to an entry and flash it, once it has rendered.
function jumpTo(id: string) {
  let tries = 0;
  const go = () => {
    const el = document.getElementById(id);
    if (!el) {
      if (tries++ < 30) setTimeout(go, 60);
      return;
    }
    el.scrollIntoView({ behavior: "smooth", block: "start" });
    el.style.transition = "background 600ms ease";
    el.style.background = "var(--paper-2)";
    setTimeout(() => {
      el.style.background = "transparent";
    }, 1400);
  };
  requestAnimationFrame(go);
}

/** `target`: a field key or a term anchor; `nonce` changes on every jump.
 *  `idPrefix` keeps anchors unique when the page and the side panel are both open. */

interface GlossaryOptions {
  target?: string | null;
  nonce?: number;
  compact?: boolean;
  idPrefix?: string;
}
export default function Glossary(options: GlossaryOptions) {
  return html`<sf-glossary .options=${options}></sf-glossary>`;
}
@customElement("sf-glossary")
export class GlossaryPage extends AnalyzerElement {
  @property({ attribute: false }) options!: GlossaryOptions;
  @state() private query = "";
  protected override willUpdate(changed: PropertyValues) {
    const previous = changed.get("options") as GlossaryOptions | undefined;
    const { nonce, target, idPrefix = "" } = this.options;
    if (changed.has("options") && target && (target !== previous?.target || nonce !== previous?.nonce)) {
      this.query = "";
      jumpTo(idPrefix + (target.startsWith("term-") ? target : "field-" + target));
    }
  }
  protected override render() {
    const { isMobile, query } = this;
    const { idPrefix = "", compact } = this.options;
    const q = query.trim().toLowerCase();

    const terms = (() => GLOSSARY_TERMS.filter((t) => !q || matches(q, t.term, t.meaning)))();
    const groups = (() =>
      GLOSSARY_GROUPS.map((g) => ({
        ...g,
        fields: g.fields.filter(
          (f) => !q || matches(q, f.label, f.key, f.header, f.meaning, f.values, shortLabel(f.key)),
        ),
      })).filter((g) => g.fields.length > 0))();
    const nothing = terms.length === 0 && groups.length === 0;

    return html`<article style=${styles({ maxWidth: 880, overflowWrap: "anywhere" })}>
      ${
        !compact
          ? html`
              ${Eyebrow({ children: html`Reference` })}
              <h1
                style=${styles({
                  fontFamily: "var(--font-display)",
                  fontWeight: 500,
                  fontSize: isMobile ? "clamp(1.4rem, 6vw, 1.9rem)" : "clamp(1.9rem, 3.1vw, 2.7rem)",
                  lineHeight: 1.1,
                  letterSpacing: "-0.022em",
                  color: "var(--fg-1)",
                  margin: "8px 0 10px",
                })}
              >
                Glossary
              </h1>
              <p
                style=${styles({ fontFamily: "var(--font-serif)", fontSize: isMobile ? 14 : 17, lineHeight: 1.55, color: "var(--fg-2)", margin: "0 0 18px", maxWidth: "66ch" })}
              >
                What the terms in this analyzer mean, and what each field holds. Elsewhere in the app, the ?
                next to a label and the "What this means" links open these explanations in a side panel.
              </p>
            `
          : null
      }
      <input
        type="search"
        .value=${query}
        @input=${(e: Event & { target: HTMLInputElement }) => (this.query = e.target.value)}
        placeholder="Search terms and fields"
        aria-label="Search the glossary"
        style=${styles({
          width: "100%",
          maxWidth: 420,
          boxSizing: "border-box",
          padding: "9px 12px",
          marginBottom: 10,
          fontFamily: "var(--font-sans)",
          fontSize: 14,
          color: "var(--fg-1)",
          background: "var(--paper-0)",
          border: "1px solid var(--border-hard)",
          borderRadius: "var(--radius-md)",
        })}
      />
      ${
        nothing
          ? html`<p style=${styles({ fontFamily: "var(--font-serif)", fontSize: 15, color: "var(--fg-3)" })}>
              Nothing matches "${query}".
            </p>`
          : null
      }
      ${
        terms.length > 0
          ? html`<section style=${styles({ marginTop: compact ? 14 : 22 })}>
              ${Eyebrow({ children: html`Key terms` })}
              <div style=${styles({ marginTop: 6 })}>
                ${terms.map(
                  (t) =>
                    html`<div
                      id=${idPrefix + termAnchor(t.term)}
                      style=${styles({ padding: "14px 0", borderBottom: "1px solid var(--border-hair)", scrollMarginTop: 12 })}
                    >
                      <div
                        style=${styles({ fontFamily: "var(--font-sans)", fontSize: 15, fontWeight: 600, color: "var(--fg-1)" })}
                      >
                        ${t.term}
                      </div>
                      <div
                        style=${styles({ fontFamily: "var(--font-serif)", fontSize: 15, lineHeight: 1.55, color: "var(--fg-2)", marginTop: 6, maxWidth: "70ch" })}
                      >
                        ${t.meaning}
                      </div>
                    </div>`,
                )}
              </div>
            </section>`
          : null
      }
      ${groups.map(
        (g) =>
          html`<section style=${styles({ marginTop: 30 })}>
            ${Eyebrow({ children: html`${g.title}` })}
            <p
              style=${styles({ fontFamily: "var(--font-serif)", fontSize: 14, lineHeight: 1.55, color: "var(--fg-3)", margin: "6px 0 4px", maxWidth: "70ch" })}
            >
              ${g.intro}
            </p>
            ${g.fields.map((f) => FieldEntry({ f, idPrefix }))}
          </section>`,
      )}
    </article>`;
  }
}
/** The glossary as a panel on the right. The page behind it stays usable. */
export function GlossaryDrawer({
  open,
  target,
  nonce,
  onClose,
}: {
  open: boolean;
  target?: string;
  nonce: number;
  onClose: () => void;
}) {
  const isMobile = window.matchMedia("(max-width: 767px)").matches;
  if (!open) return null;
  return html`<aside
    role="complementary"
    aria-label="Glossary"
    style=${styles({
      position: "fixed",
      top: 0,
      right: 0,
      bottom: 0,
      width: isMobile ? "100vw" : 440,
      zIndex: 90,
      background: "var(--paper-0)",
      borderLeft: "1px solid var(--border-hard)",
      boxShadow: "var(--shadow-lg, 0 10px 32px rgba(0,0,0,0.18))",
      display: "flex",
      flexDirection: "column",
    })}
  >
    <div
      style=${styles({
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        padding: isMobile ? "12px 14px" : "14px 20px",
        borderBottom: "1px solid var(--border-hair)",
        flexShrink: 0,
      })}
    >
      <span
        style=${styles({ fontFamily: "var(--font-display)", fontSize: 20, fontWeight: 500, color: "var(--fg-1)" })}
        >Glossary</span
      >
      <button
        @click=${onClose}
        aria-label="Close the glossary"
        style=${styles({
          background: "transparent",
          border: "1px solid var(--border-hard)",
          borderRadius: "var(--radius-md)",
          padding: "4px 10px",
          fontFamily: "var(--font-sans)",
          fontSize: 12,
          cursor: "pointer",
          color: "var(--fg-2)",
        })}
      >
        Close ×
      </button>
    </div>
    <div
      class="ed-scroll"
      style=${styles({ flex: 1, minHeight: 0, overflowY: "auto", padding: isMobile ? "12px 14px 28px" : "14px 20px 32px" })}
    >
      ${Glossary({ compact: true, target, nonce, idPrefix: "gd-" })}
    </div>
  </aside>`;
}
