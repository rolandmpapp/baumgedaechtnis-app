import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createThirdPartyNotices, cssImports, packageForModule} from '../scripts/third-party-notices.mjs';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url))).replaceAll('\\', '/');
const nm = name => root + '/node_modules/' + name;
const version = name => JSON.parse(readFileSync(nm(name) + '/package.json', 'utf8')).version;

test('module ids map to the npm package that ships them', () => {
  assert.deepEqual(packageForModule(nm('react/cjs/react.production.js'), root), {name:'react', dir:nm('react')});
  assert.deepEqual(packageForModule(nm('@radix-ui/react-dialog/dist/index.mjs?commonjs-es-import'), root), {name:'@radix-ui/react-dialog', dir:nm('@radix-ui/react-dialog')});
  assert.equal(packageForModule(nm('@radix-ui/react-dialog/node_modules/@radix-ui/react-slot/dist/index.mjs'), root).dir, nm('@radix-ui/react-dialog/node_modules/@radix-ui/react-slot'));
  assert.equal(packageForModule('\0vite/modulepreload-polyfill.js', root).name, 'vite');
  assert.equal(packageForModule('\0rolldown/runtime.js', root).name, 'rolldown');
  assert.equal(packageForModule(root + '/app/page.tsx', root), null);
});

test('css imports are found without commented-out rules', () => {
  assert.deepEqual(cssImports('@import "tailwindcss";\n/* @import "ignored"; */\n@import url(\'../vendor/x.css\');'), ['tailwindcss', '../vendor/x.css']);
});

test('notices list bundled packages with their unchanged license texts', () => {
  const ids = [
    nm('react/index.js'), nm('react/cjs/react.production.js'), nm('lucide-react/dist/esm/icons/tree-pine.mjs'),
    nm('@radix-ui/react-dialog/dist/index.mjs'), nm('react-remove-scroll-bar/dist/es2015/index.js'),
    '\0vite/modulepreload-polyfill.js', root + '/app/globals.css', root + '/app/page.tsx',
  ];
  const result = createThirdPartyNotices({root, moduleIds:ids, projectNotice:'Baumgedächtnis\nCopyright 2026 Roland Papp'});
  const names = result.entries.map(e => e.name);
  for (const name of ['react', 'lucide-react', '@radix-ui/react-dialog', 'vite', 'tailwindcss', 'tw-animate-css', 'vendor/shadcn-tailwind-4.13.0.css']) assert(names.includes(name), name);
  assert.equal(names.filter(n => n === 'react').length, 1);
  assert.match(result.text, new RegExp('react ' + version('react').replaceAll('.', '\\.') + ' +MIT'));
  assert.match(result.text, /lucide-react [\d.]+ +ISC/);
  assert(result.text.includes(readFileSync(nm('react/LICENSE'), 'utf8').trimEnd()));
  assert(result.text.includes(readFileSync(nm('lucide-react/LICENSE'), 'utf8').trimEnd()));
  assert(result.text.includes(readFileSync(root + '/vendor/shadcn-tailwind-4.13.0.LICENSE.md', 'utf8').trimEnd()));
  assert(!result.text.includes('# Licenses of bundled dependencies'));
  assert.deepEqual(result.missing, ['react-remove-scroll-bar ' + version('react-remove-scroll-bar') + ' (MIT)']);
  assert.deepEqual(result.unassigned, []);
  assert(result.text.startsWith('Baumgedächtnis – Lizenzen und Hinweise'));
});
