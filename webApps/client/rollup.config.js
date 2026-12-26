import fs from 'fs';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

import terser from "@rollup/plugin-terser";
import resolve from "@rollup/plugin-node-resolve";
import replace from "@rollup/plugin-replace";
import copy from 'rollup-plugin-copy';
import { rollupPluginHTML as html } from '@web/rollup-plugin-html';

// Establish __dirname for ESM
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Read and parse package.json
const pkgPath = join(__dirname, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));

function getCustomVersion(version) {
  const date = new Date();

  const formattedDate = date.toLocaleString('en-US', {
    hour12: false,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
  });

  return `Built on ${formattedDate}`;
}

function getLocalesHash() {
  const localesDir = join(__dirname, 'locales');
  const hash = createHash('md5');

  const walk = (dir) => {
    for (const file of fs.readdirSync(dir)) {
      const fullPath = join(dir, file);
      const stat = fs.statSync(fullPath);
      if (stat.isDirectory()) {
        walk(fullPath);
      } else {
        hash.update(fs.readFileSync(fullPath));
      }
    }
  };

  walk(localesDir);
  return hash.digest('hex').slice(0, 8);
}

const localesHash = getLocalesHash();

// Keep dev and production font lists identical. Preserve Fontsource's unicode
// ranges so each browser only requests the weights and scripts it uses.
function clientFonts() {
  const assets = new Map();
  const add = (source, extension) => {
    const hash = createHash('sha256').update(source).digest('hex').slice(0, 16);
    const fileName = 'fonts/' + hash + extension;
    assets.set(fileName, source);
    return '/' + fileName;
  };
  const css = fs.readFileSync(join(__dirname, 'client-fonts.css'), 'utf8')
    .replace(/@import url\("\/([^"]+)"\);/g, (_, name) => {
      const path = join(__dirname, name);
      const folder = dirname(path);
      assets.set('fonts/' + folder.split(/[\\/]/).pop() + '-LICENSE.txt',
        fs.readFileSync(join(folder, 'LICENSE')));
      return fs.readFileSync(path, 'utf8').replace(
        /url\(["']?\.\/([^"')]+\.woff2)["']?\)/g,
        (_, file) => 'url(' + add(fs.readFileSync(join(folder, file)), '.woff2') + ')'
      );
    });
  const href = add(css, '.css');
  return {
    href,
    plugin: {
      name: 'client-fonts',
      buildStart() {
        for (const [fileName, source] of assets) {
          this.emitFile({ type: 'asset', fileName, source });
        }
      },
    },
  };
}

function publicAssetsWorker() {
  return {
    name: 'public-assets-worker',
    generateBundle(_, bundle) {
      const publicAssets = Object.values(bundle)
        .filter(output => output.type === 'chunk' || /^emoji\/\w+\.json$/.test(output.fileName) || /^fonts\/\w+\.(woff2|css)$/.test(output.fileName))
        .map(output => '/' + output.fileName)
        .sort();
      const source = fs.readFileSync(join(__dirname, 'sw.js'), 'utf8')
        .replace('/*__PUBLIC_ASSETS__*/[]', JSON.stringify(publicAssets))
        .replace('__PUBLIC_LOCALES__', 'locales-' + localesHash)
        .replace("/*__OFFLINE_HTML__*/'Offline'", () =>
          JSON.stringify(fs.readFileSync(join(__dirname, 'offline.html'), 'utf8')));
      const version = createHash('sha256')
        .update(source)
        .digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: source.replace('__ASSET_VERSION__', version),
      });
    },
  };
}

export function createClientConfig({ dir = 'dist', modules = 'ts-out', includeLegacy = true } = {}) {
  const fonts = clientFonts();
  const emojiData = fs.readFileSync(join(__dirname, "node_modules/emoji-picker-element-data/en/emojibase/data.json"));
  const emojiFile = "emoji/" + createHash("sha256").update(emojiData).digest("hex").slice(0, 16) + ".json";
  const input = fs.readFileSync(join(__dirname, 'index.html'), 'utf8')
    .replace('/client-fonts.css', fonts.href)
    .replace('/ts-out/', `/${modules}/`);
  return {
    output: {
      entryFileNames: '[hash].js',
      chunkFileNames: '[hash].js',
      assetFileNames: '[hash][extname]',
      format: /** @type {const} */ ('es'),
      dir,
    },
    onwarn(warning, warn) {
      if (warning.code !== 'THIS_IS_UNDEFINED') warn(warning);
    },
    plugins: [
      replace({ preventAssignment: true, 'Reflect.decorate': 'undefined' }),
      replace({
        preventAssignment: true,
        __VERSION__: getCustomVersion(pkg.version),
        __EMOJI_SOURCE__: JSON.stringify("/" + emojiFile),
        __LOCALES_DIR__: `"locales-${localesHash}"`,
      }),
      html({
        input: { html: input, name: 'index.html' },
        minify: true,
        publicPath: '/',
        injectServiceWorker: false,
        extractAssets: false,
        transformHtml: page => page.replace('</body>', `<script>
          if ('serviceWorker' in navigator) {
            window.addEventListener('load', () => {
              navigator.serviceWorker.register('/sw.js').catch(error =>
                console.warn('Service worker unavailable', error));
            });
          }
        </script></body>`),
      }),
      copy({
        targets: [
          { src: 'locales/*', dest: `${dir}/locales-${localesHash}` },
          { src: 'topo', dest: dir },
          { src: 'images', dest: dir },
          { src: 'styles', dest: dir },
          { src: 'offline.html', dest: dir },
          ...(includeLegacy ? [
            { src: '../old/client/build/bundled/src', dest: dir },
            { src: '../old/client/build/bundled/bower_components', dest: dir },
          ] : []),
        ],
      }),
      {
        name: "client-emoji",
        buildStart() {
          this.emitFile({ type: "asset", fileName: emojiFile, source: emojiData });
          this.emitFile({ type: "asset", fileName: "emoji/LICENSE.txt", source:
            fs.readFileSync(join(__dirname, "node_modules/emoji-picker-element-data/LICENSE")) });
        },
      },
      fonts.plugin,
      publicAssetsWorker(),
      resolve(),
      terser({ maxWorkers: 4 }),
    ],
  };
}

export default createClientConfig();
