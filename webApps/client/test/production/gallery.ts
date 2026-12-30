import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { firefox, output } from "./browser.ts";

// Measurements from the original client review, using the same group, language
// and viewport. The JS total includes only the entry and its static imports.
const original = { gzip: 435_574, firstVote: 827 };
const pairs = [
  ["standard", "English", "390 × 844"],
  ["narrow", "Narrow", "320 × 844"],
  ["rtl", "Arabic", "390 × 844 · Right to left"],
  ["long", "German", "320 × 844 · Long names"],
  ["categories", "Icelandic", "360 × 844 · With categories"],
  ["media", "Cover images", "390 × 844"],
  ["enlarged", "200% text", "390 × 844 · Scrolled to search"],
  ["dark", "Dark theme", "390 × 844"],
  ["contrast", "High contrast", "390 × 844"],
];
const groups = [
  ["Participation", [
    ["detail", "Open an idea from the keyboard"], ["direct-post", "Follow a shared idea link"],
    ["login", "Sign in"], ["new-idea", "Propose an idea"], ["emoji", "Pick an emoji"],
    ["ratings", "Give a custom rating"], ["share", "Share an idea"], ["translate", "Choose automatic translation"],
    ["consent", "Review cookie choices"], ["enlarged-heading", "Read the group at 200%"],
  ]],
  ["Failures and recovery", [
    ["vote-error", "Retry a rejected vote"], ["review-pending", "Review an unconfirmed submission"],
    ["vote-limit", "Reach the group vote limit"], ["retry-ratings", "Retry loading ratings"],
    ["update", "Choose when to reload"], ["offline", "Visit a page offline"],
    ["not-found", "Return from an unknown link"],
  ]],
  ["Recording", [["audio-preview", "Listen before uploading"], ["video-preview", "Preview a video"]]],
  ["Projects and groups", [
    ["domain", "Browse projects"], ["folder", "Open a project folder"], ["community", "Browse groups"],
    ["community-narrow", "Long title at 320 px"], ["community-tablet", "Long title at 768 px"],
    ["community-wide", "Long title at 1280 px"], ["charts", "Compare targets and results"],
  ]],
  ["Desktop layouts", [["desktop", "Default list"], ["media-wide", "Ideas with covers"], ["grid", "Grid of ideas"]]],
] as const;

export function writeReview(captured: Set<string>, firstVote: number, compactVote: number) {
  const { gzipBytes, budget } = JSON.parse(readFileSync("test-results/production/size.json", "utf8"));
  assert.ok(compactVote > 0 && firstVote > compactVote);
  const savings = Math.round(100 * (1 - gzipBytes / original.gzip));
  const bytes = (n: number) => n.toLocaleString("en");
  const image = (name: string, label: string) => {
    if (firefox && name.endsWith("-preview") && captured.has(name.replace("-preview", "-file"))) {
      const kind = name.split("-")[0];
      name = kind + "-file";
      label = "Choose an " + (kind === "audio" ? "audio file" : "existing video");
    }
    assert.ok(captured.has(name), "Capture missing from this test run " + name);
    const png = readFileSync(`${output}/${name}.png`).toString("base64");
    return `<figure data-screen="${name}">
      <figcaption>${label}</figcaption>
      <button class="zoom" aria-label="Enlarge ${label}"><img alt="${label}" src="data:image/png;base64,${png}"></button>
    </figure>`;
  };
  const review = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>Your Priorities · Client review</title>
<style>
* { box-sizing: border-box }
body { margin:0; background:#f6f6f1; color:#1a2425; font: 1rem/1.55 system-ui,sans-serif }
main,header,footer { max-width: 68rem; margin: auto; padding: 0 clamp(1rem,4vw,3rem) }
header, .row { display:flex; align-items:center; justify-content:space-between; gap:.75rem; flex-wrap:wrap }
header { padding-block:1.5rem; border-bottom:1px solid #d5d9d5; font-weight:680 }
.brand { display:flex; align-items:center; gap:.65rem }
.brand::before { content:""; width:1rem; height:1rem; border-radius:50%; background:#ffdc2f; box-shadow: inset 0 0 0 1px #dbc024 }
small,footer,.meta { color:#485857; font-size:.875rem }
h1,h2,p,figure { margin:0 }
h1,h2 { text-wrap:balance; line-height:1.15; letter-spacing:-.035em }
h1 { font-size:clamp(2rem,5.5vw,3.75rem); max-width:22ch; margin-block:2.25rem .75rem }
h2 { font-size:clamp(1.45rem,3vw,2rem) }
p { max-width:70ch; margin:.5rem 0; color:#394a49 }
.metrics { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(13rem,100%),1fr)); gap:1rem; margin:2rem 0 1rem }
.metric { background:#fff; border:1px solid #d9dedb; border-radius:1rem; padding:1.25rem }
strong { display:block; font-weight:720; font-size:2.1rem; letter-spacing:-.04em; line-height:1.25; font-variant-numeric:tabular-nums }
.metric:first-child { background:#193d3a; border-color:#193d3a; color:#fff }
.metric:first-child strong { color:#ffe166 }
.metric:first-child small { color:#d8e9e6 }
section { padding-block:2rem; margin-top:1.25rem; border-top:1px solid #d5d9d5 }
button { font:inherit; color:inherit; cursor:pointer }
button:focus-visible { outline:3px solid #007565; outline-offset:3px }
.filters { display:flex; flex-wrap:wrap; gap:.5rem; margin-top:1.5rem }
.filters button,dialog button { border:1px solid #b9c4c0; border-radius:2rem; background:white; padding:.65rem 1rem; font-weight:600; font-size:.9rem }
.filters button[aria-pressed=true] { background:#ffdf42; border-color:#ffdf42 }
.filters button:hover { border-color:#193d3a }
.pair,.gallery { display:grid; gap:clamp(1rem,2vw,2rem) }
.pair { grid-template-columns:repeat(2,minmax(0,390px)); justify-content:center; margin:1rem auto 0 }
.gallery { grid-template-columns:repeat(auto-fit,minmax(min(13rem,100%),1fr)); margin-top:1rem }
.gallery figure { max-width:28rem }
[hidden] { display:none!important }
figcaption { font-size:.95rem; font-weight:650; line-height:1.4; margin:.75rem 0 }
.gallery figcaption { min-height:2.8em }
.zoom { display:block; width:100%; background:white; padding:0; border:1px solid #cbd4cf; border-radius:1rem; overflow:hidden; cursor:zoom-in; box-shadow:0 4px 12px #18272009 }
.zoom:hover { border-color:#193d3a; box-shadow:0 5px 16px #18272016 }
img { display:block; width:100%; height:auto }
.gallery img { aspect-ratio: 3 / 4; object-fit:cover; object-position:top }
.gallery.wide img { aspect-ratio:1280 / 980 }
dialog { padding:0; border:0; border-radius:1rem; max-height:96dvh; max-width:min(98vw,1280px); color:inherit }
dialog::backdrop { background:#0e1c1de0 }
dialog .row { background:#f6f6f1; padding:.5rem 1rem; position:sticky; top:0; border-bottom:1px solid #d9dedb }
dialog img { width:auto; max-width:100% }
footer { padding-block:2rem; border-top:1px solid #d5d9d5 }
@media (max-width:38rem) { .pair { grid-template-columns:minmax(0,390px) } }
</style>
</head>
<body>
<header><span class="brand">Your Priorities</span><span class="meta">Local client review · ${firefox ? "Firefox" : "Chrome"}</span></header>
<main>
  <h1>Voting fits on the first screen</h1>
  <p>On the sample group, the first vote moves ${original.firstVote - Math.round(firstVote)} pixels up the page.
  Participation counts stay visible by default. Switch to compact view to see more ideas.</p>
  <div class="metrics">
    <div class="metric">Initial JavaScript<strong>${savings}% smaller</strong><small>${bytes(original.gzip)} → ${bytes(gzipBytes)} bytes gzipped</small></div>
    <div class="metric">First vote · Default<strong>${Math.round(firstVote)} px</strong><small>Originally ${original.firstVote} px from the top</small></div>
    <div class="metric">First vote · Compact<strong>${Math.round(compactVote)} px</strong><small>${Math.round(firstVote - compactVote)} px above the default</small></div>
  </div>
  <p class="meta">Measured in English at 390 × 844 CSS pixels without cover photos. The original measurements used Chrome. The ${bytes(budget)} byte budget covers the entry script and its static imports. Download size alone doesn’t predict load time.</p>
  <section>
    <div class="row"><h2>Compare mobile views</h2><span id="size" aria-live="polite" class="meta">${pairs[0][2]}</span></div>
    <div class="filters" role="group" aria-label="Compare layouts">
      ${pairs.map(([id, label, dimensions]) => `<button data-pair="${id}" data-size="${dimensions}" aria-controls="${id}" aria-pressed="${id === "standard"}">${label}</button>`).join("")}
    </div>
    ${pairs.map(([id]) => `<div class="pair" id="${id}"${id === "standard" ? "" : " hidden"}>
      ${image(id === "standard" ? "mobile" : id, "Default")}
      ${image(id === "standard" ? "compact" : "compact-" + id, "Compact")}
    </div>`).join("")}
  </section>
  ${groups.map(([title, items]) => `<section><h2>${title}</h2><div class="gallery${title === "Desktop layouts" ? " wide" : ""}">
    ${items.map(([name, label]) => image(name, label)).join("")}
  </div></section>`).join("")}
</main>
<footer>These screenshots use local sample responses and simulated microphones and cameras. Select an image to see it in full. All images are embedded for offline viewing.</footer>
<dialog aria-labelledby="previewLabel"><div class="row"><span id="previewLabel"></span><button>Close</button></div><img alt=""></dialog>
<script>
const filters = document.querySelectorAll("[data-pair]");
for (const button of filters) {
  button.addEventListener("click", () => {
    for (const filter of filters) {
      filter.setAttribute("aria-pressed", String(filter === button));
      document.getElementById(filter.dataset.pair).hidden = filter !== button;
    }
    document.querySelector("#size").textContent = button.dataset.size;
  });
}
const dialog = document.querySelector("dialog");
const preview = dialog.querySelector("img");
dialog.querySelector("button").addEventListener("click", () => dialog.close());
for (const button of document.querySelectorAll(".zoom")) {
  button.addEventListener("click", () => {
    const source = button.querySelector("img");
    preview.src = source.src;
    preview.alt = source.alt;
    dialog.querySelector("#previewLabel").textContent = source.alt;
    dialog.showModal();
    dialog.scrollTop = 0;
  });
}
</script>
</body>
</html>`;
  const file = resolve(output, "..", "index.html");
  writeFileSync(file, review);
  return file;
}
