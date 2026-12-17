import { html } from "lit";
import { styles, type Styles } from "../elements";
import { fieldMeaning, hasField, termAnchor, termMeaning } from "../glossary";

function showDefinition(event: MouseEvent, target?: string) {
  event.stopPropagation();
  (event.currentTarget as HTMLElement).dispatchEvent(
    new CustomEvent("sf-glossary", { bubbles: true, detail: target }),
  );
}
const linkStyle: Styles = {
  background: "transparent",
  border: 0,
  padding: 0,
  cursor: "pointer",
  fontFamily: "var(--font-sans)",
  color: "var(--fg-3)",
  textDecoration: "underline",
  textUnderlineOffset: 2,
  textDecorationColor: "var(--border-hard)",
};

/** Text link: "About this field in the glossary", for menus and panels. */
export function GlossaryLink({
  field,
  term,
  children,
  style,
}: {
  field?: string;
  term?: string;
  children?: unknown;
  style?: Styles;
}) {
  if (field && !hasField(field)) return null;
  const target = field ?? (term ? termAnchor(term) : undefined);
  return html`<button
    type="button"
    @click=${(e: MouseEvent & { currentTarget: HTMLElement }) => showDefinition(e, target)}
    style=${styles({ ...linkStyle, fontSize: 11, ...style })}
  >
    ${children ?? "Glossary →"}
  </button>`;
}

/** Small "?" next to a label; hover shows the meaning, click opens the glossary entry. */
export function GlossaryHint({ field, term, color }: { field?: string; term?: string; color?: string }) {
  const meaning = field ? fieldMeaning(field) : term ? termMeaning(term) : undefined;
  if (!meaning) return null;
  const target = field ?? (term ? termAnchor(term) : undefined);
  const name = field ?? term ?? "";
  return html`<button
    type="button"
    @click=${(e: MouseEvent & { currentTarget: HTMLElement }) => showDefinition(e, target)}
    title=${`${meaning} (click to open the glossary)`}
    aria-label=${`Glossary: ${name}`}
    style=${styles({
      width: 15,
      height: 15,
      borderRadius: 999,
      border: `1px solid ${color ?? "var(--border-hard)"}`,
      background: "transparent",
      color: color ?? "var(--fg-3)",
      cursor: "pointer",
      padding: 0,
      fontFamily: "var(--font-sans)",
      fontSize: 10,
      fontWeight: 600,
      lineHeight: "13px",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      verticalAlign: "middle",
      textTransform: "none",
      letterSpacing: 0,
    })}
  >
    ?
  </button>`;
}
