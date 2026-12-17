import { defineConfig } from "vite";
import autoprefixer from "autoprefixer";
import tailwindcss from "tailwindcss";

export default defineConfig({
  base: "/api/live-workflows/package-views/skills-first/",
  css: {
    postcss: {
      plugins: [tailwindcss({ content: ["./index.html", "./src/**/*.ts"] }), autoprefixer()],
    },
  },
  build: { outDir: "build" },
});
