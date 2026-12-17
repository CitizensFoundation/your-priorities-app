import { html } from "lit";
import { styles, type Styles } from "../elements";

// ---------- Accent palette (one per analysis area) ----------
export interface Accent {
  surface: string;
  soft: string;
  swatch: string;
  primary: string;
  deep: string;
  label: string;
}

export const ACCENTS: Record<string, Accent> = {
  terracotta: {
    surface: "#E6EBF5",
    soft: "#C9D3E9",
    swatch: "#6B85C2",
    primary: "#2F4FA6",
    deep: "#1F3577",
    label: "Degree",
  },
  sage: {
    surface: "#E2EDE6",
    soft: "#C2DCCC",
    swatch: "#5DA37F",
    primary: "#2D7A5A",
    deep: "#1C5640",
    label: "License",
  },
  olive: {
    surface: "#F4E5DC",
    soft: "#E5C5B5",
    swatch: "#C57A60",
    primary: "#A24830",
    deep: "#7A3322",
    label: "Legal",
  },
};

export type AccentName = keyof typeof ACCENTS;
export function accent(name: string): Accent {
  return ACCENTS[name] ?? ACCENTS.terracotta;
}

// ---------- Eyebrow ----------
export function Eyebrow({ children, color, dot }: { children: unknown; color?: string; dot?: string }) {
  return html`<div
    style=${styles({
      fontFamily: "var(--font-sans)",
      fontSize: 10.5,
      fontWeight: 600,
      textTransform: "uppercase",
      letterSpacing: "var(--tracking-eyebrow)",
      color: color || "var(--fg-3)",
      display: "inline-flex",
      alignItems: "center",
      gap: 6,
    })}
  >
    ${dot ? html`<span style=${styles({ width: 6, height: 6, borderRadius: 999, background: dot, display: "inline-block" })}></span>` : null}
    ${children}
  </div>`;
}

// ---------- BigNumeral ----------
const NUM_PX: Record<string, number> = { sm: 22, md: 28, lg: 36, xl: 48, xxl: 64 };
const NUM_CLASS: Record<string, string> = {
  sm: "num-sm",
  md: "num-md",
  lg: "num-lg",
  xl: "num-lg",
  xxl: "num-lg",
};

export function BigNumeral({
  n,
  size = "lg",
  color,
  italic,
  of,
  ofLabel,
}: {
  n: number;
  size?: "sm" | "md" | "lg" | "xl" | "xxl";
  color?: string;
  italic?: boolean;
  of?: number | null;
  ofLabel?: string;
}) {
  return html`<span
    style=${styles({ display: "inline-flex", alignItems: "baseline", gap: 10, flexWrap: "wrap" })}
  >
    <span
      class=${NUM_CLASS[size]}
      style=${styles({
        fontFamily: "var(--font-display)",
        fontSize: NUM_PX[size] ?? 36,
        fontStyle: italic ? "italic" : "normal",
        fontWeight: 400,
        lineHeight: 0.95,
        letterSpacing: "-0.02em",
        color: color || "var(--fg-1)",
        fontVariationSettings: '"opsz" 36',
        fontFeatureSettings: '"lnum" 1, "tnum" 1',
      })}
      >${n.toLocaleString()}</span
    >
    ${
      of != null
        ? html`<span
            style=${styles({ fontFamily: "var(--font-serif)", fontSize: 13, color: "var(--fg-3)", fontStyle: "italic" })}
          >
            of ${of.toLocaleString()}${ofLabel ? ` ${ofLabel}` : ""}
          </span>`
        : null
    }
  </span>`;
}

// ---------- Donut ----------
export function Donut({
  n,
  of,
  size = 44,
  color,
  thickness = 7,
}: {
  n: number;
  of: number;
  size?: number;
  color?: string;
  thickness?: number;
}) {
  const pct = of > 0 ? Math.min(1, n / of) : 0;
  const r = size / 2 - thickness / 2;
  const c = 2 * Math.PI * r;
  const dash = c * pct;
  const percent = of > 0 ? Math.round((n / of) * 1000) / 10 : 0;
  return html`<div style=${styles({ position: "relative", width: size, height: size, flexShrink: 0 })}>
    <svg
      width=${size}
      height=${size}
      viewBox=${`0 0 ${size} ${size}`}
      style=${styles({ transform: "rotate(-90deg)" })}
    >
      <circle
        cx=${size / 2}
        cy=${size / 2}
        r=${r}
        fill="none"
        stroke="var(--paper-2)"
        stroke-width=${thickness}
      ></circle>
      <circle
        cx=${size / 2}
        cy=${size / 2}
        r=${r}
        fill="none"
        stroke=${color || "var(--accent)"}
        stroke-width=${thickness}
        stroke-linecap="butt"
        stroke-dasharray=${`${dash} ${c - dash}`}
      ></circle>
    </svg>
    <div
      style=${styles({
        position: "absolute",
        inset: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "var(--font-mono)",
        fontSize: 10,
        fontWeight: 600,
        color: "var(--fg-2)",
        fontFeatureSettings: '"lnum" 1, "tnum" 1',
      })}
    >
      ${percent.toFixed(percent >= 10 ? 0 : 1)}%
    </div>
  </div>`;
}

// ---------- RatioBar ----------
export function RatioBar({
  n,
  of,
  color,
  faded,
}: {
  n: number;
  of: number;
  color?: string;
  faded?: boolean;
}) {
  const pct = of > 0 ? Math.min(1, n / of) : 0;
  return html`<div
    style=${styles({ height: 3, width: "100%", background: "var(--paper-2)", borderRadius: 999, overflow: "hidden", opacity: faded ? 0.55 : 1 })}
  >
    <div
      style=${styles({ height: "100%", width: `${pct * 100}%`, background: color || "var(--accent)", transition: "width 320ms var(--ease-standard)" })}
    ></div>
  </div>`;
}

// ---------- Spine (left-rail funnel) ----------
export function Spine({
  items,
  color,
  max,
  onItem,
  activeIndex,
}: {
  items: { n: number; label: string }[];
  color: string;
  max?: number;
  onItem?: (i: number) => void;
  activeIndex?: number;
}) {
  const M = max ?? Math.max(...items.map((i) => i.n), 1);
  return html`<div style=${styles({ display: "flex", flexDirection: "column", gap: 6 })}>
    ${items.map((it, i) => {
      const w = M > 0 ? Math.max(8, (it.n / M) * 100) : 0;
      const active = activeIndex === i;
      const inner = html`
        <span
          style=${styles({
            fontFamily: "var(--font-mono)",
            fontSize: 11,
            color: active ? color : "var(--fg-2)",
            minWidth: 36,
            textAlign: "right",
            fontWeight: active ? 700 : 400,
            fontFeatureSettings: '"lnum" 1, "tnum" 1',
          })}
          >${it.n.toLocaleString()}</span
        >
        <div style=${styles({ flex: 1, position: "relative" })}>
          <div
            style=${styles({ height: 4, width: `${w}%`, background: color, borderRadius: 999, opacity: active ? 1 : 0.85 })}
          ></div>
          <div
            style=${styles({ fontFamily: "var(--font-sans)", fontSize: 11, color: active ? "var(--fg-1)" : "var(--fg-3)", marginTop: 3, lineHeight: 1.3, fontWeight: active ? 600 : 400 })}
          >
            ${it.label}
          </div>
        </div>
      `;
      return onItem
        ? html`<button
            @click=${() => onItem(i)}
            style=${styles({
              display: "flex",
              alignItems: "baseline",
              gap: 8,
              width: "100%",
              textAlign: "left",
              background: active ? "var(--paper-0)" : "transparent",
              border: 0,
              borderRadius: "var(--radius-sm)",
              padding: "4px 6px",
              margin: "0 -6px",
              cursor: "pointer",
              transition: "background var(--dur-fast) var(--ease-standard)",
            })}
            @mouseenter=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
              if (!active) e.currentTarget.style.background = "var(--paper-2)";
            }}
            @mouseleave=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
              if (!active) e.currentTarget.style.background = "transparent";
            }}
          >
            ${inner}
          </button>`
        : html`<div style=${styles({ display: "flex", alignItems: "baseline", gap: 8 })}>${inner}</div>`;
    })}
  </div>`;
}

// ---------- Chips ----------
export function StaticChip({ label, color }: { label: string; color?: string }) {
  return html`<span
    style=${styles({
      display: "inline",
      color: color || "var(--fg-1)",
      fontFamily: "var(--font-serif)",
      fontStyle: "italic",
      borderBottom: `1px dotted ${color || "var(--ink-3)"}`,
      paddingBottom: 1,
    })}
    >${label}</span
  >`;
}

export function LockedChip({ label }: { label: string }) {
  return html`<span
    style=${styles({
      display: "inline-flex",
      alignItems: "baseline",
      gap: 4,
      color: "var(--fg-3)",
      fontFamily: "var(--font-serif)",
      fontStyle: "italic",
      borderBottom: "1px dotted var(--ink-4)",
      paddingBottom: 1,
    })}
  >
    <span style=${styles({ fontFamily: "var(--font-mono)", fontSize: 9, opacity: 0.65 })}>◇</span>
    ${label}
  </span>`;
}

export function EditableChip({
  label,
  color,
  onClick,
}: {
  label: string;
  color?: string;
  onClick: (e: MouseEvent & { currentTarget: HTMLButtonElement }) => void;
}) {
  return html`<button
    @click=${onClick}
    style=${styles({
      display: "inline-flex",
      alignItems: "baseline",
      gap: 4,
      padding: "1px 6px",
      margin: "0 1px",
      background: "transparent",
      border: 0,
      borderBottom: `1.5px solid ${color || "var(--accent)"}`,
      color: color || "var(--terracotta-700)",
      fontFamily: "var(--font-serif)",
      fontStyle: "italic",
      fontSize: "inherit",
      lineHeight: "inherit",
      cursor: "pointer",
      borderRadius: 0,
      transition: "background var(--dur-fast) var(--ease-standard)",
    })}
    @mouseenter=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
      e.currentTarget.style.background = "rgba(47, 79, 166, 0.08)";
    }}
    @mouseleave=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
      e.currentTarget.style.background = "transparent";
    }}
  >
    <span style=${styles({ fontFamily: "var(--font-mono)", fontSize: 10, fontStyle: "normal", opacity: 0.5 })}
      >[</span
    >
    ${label}
    <span style=${styles({ fontFamily: "var(--font-mono)", fontSize: 10, fontStyle: "normal", opacity: 0.5 })}
      >▾]</span
    >
  </button>`;
}

// ---------- Popover ----------
const popBtn: Styles = {
  background: "transparent",
  border: 0,
  color: "var(--link)",
  fontSize: 11,
  textDecoration: "underline",
  textUnderlineOffset: 2,
  cursor: "pointer",
  padding: 0,
};

export function Popover({
  open,
  anchor,
  onClose,
  title,
  subtitle,
  extra,
  options,
  checked,
  onToggle,
  onAll,
  onNone,
  optionLabel,
}: {
  open: boolean;
  anchor: DOMRect | null;
  onClose: () => void;
  title: string;
  subtitle?: string;
  extra?: unknown;
  options: string[];
  checked: Set<string>;
  onToggle: (opt: string) => void;
  onAll: () => void;
  onNone: () => void;
  optionLabel?: (opt: string) => string;
}) {
  if (!open || !anchor) return null;
  const W = 300,
    MAXH = 340;
  const left = Math.min(anchor.left, window.innerWidth - W - 12);
  const flipUp = anchor.bottom + MAXH + 8 > window.innerHeight;
  const style: Styles = flipUp
    ? { position: "fixed", left, bottom: window.innerHeight - anchor.top + 4, width: W }
    : { position: "fixed", left, top: anchor.bottom + 4, width: W };
  return html`<sf-popup @dismiss=${onClose}
    >${html`<div
      style=${styles({
        ...style,
        zIndex: 100,
        background: "var(--paper-0)",
        border: "1px solid var(--border-hard)",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-lg)",
        overflow: "hidden",
        fontFamily: "var(--font-sans)",
      })}
      @click=${(e: MouseEvent & { currentTarget: HTMLElement }) => e.stopPropagation()}
    >
      <div style=${styles({ padding: "12px 14px 10px", borderBottom: "1px solid var(--border-hair)" })}>
        <div style=${styles({ fontSize: 13, fontWeight: 600, color: "var(--fg-1)" })}>${title}</div>
        ${subtitle ? html`<div style=${styles({ fontSize: 11, color: "var(--fg-3)", marginTop: 3, lineHeight: 1.4 })}>${subtitle}</div>` : null}
        ${extra ? html`<div style=${styles({ marginTop: 5 })}>${extra}</div>` : null}
      </div>
      <div
        style=${styles({ display: "flex", justifyContent: "flex-end", gap: 4, padding: "6px 14px 0", fontSize: 11 })}
      >
        <button @click=${onAll} style=${styles(popBtn)}>All</button>
        <span style=${styles({ color: "var(--ink-4)" })}>·</span>
        <button @click=${onNone} style=${styles(popBtn)}>None</button>
      </div>
      <div style=${styles({ padding: "4px 8px 10px", maxHeight: MAXH - 90, overflowY: "auto" })}>
        ${options.map((opt) => {
          const on = checked.has(opt);
          return html`<label
            style=${styles({
              display: "flex",
              alignItems: "flex-start",
              gap: 8,
              padding: "6px 8px",
              borderRadius: "var(--radius-sm)",
              cursor: "pointer",
              fontSize: 13,
              color: "var(--fg-1)",
            })}
            @mouseenter=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
              e.currentTarget.style.background = "var(--paper-1)";
            }}
            @mouseleave=${(e: MouseEvent & { currentTarget: HTMLElement }) => {
              e.currentTarget.style.background = "transparent";
            }}
          >
            <input
              type="checkbox"
              .checked=${on}
              @change=${() => onToggle(opt)}
              style=${styles({ marginTop: 2 })}
            />
            <span style=${styles({ lineHeight: 1.4 })}>${optionLabel ? optionLabel(opt) : opt}</span>
          </label>`;
        })}
      </div>
    </div>`}</sf-popup
  >`;
}
