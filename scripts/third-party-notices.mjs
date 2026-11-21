// Writes dist/THIRD-PARTY-NOTICES.txt during `vite build`.
// The package list comes from the modules that are really in the bundle, so
// unused dependencies are not listed and build-time code that ships is.
// License texts are copied unchanged from node_modules; nothing is invented.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

export const NOTICES_FILE = 'THIRD-PARTY-NOTICES.txt';
const LICENSE_FILE = /^(licen[cs]e|copying)([.-].*)?$/i;
const NOTICE_FILE = /^notice(\.(md|txt))?$/i;
// Helper modules that the bundler injects without a node_modules path.
const VIRTUAL_PACKAGES = [['rolldown/', 'rolldown'], ['vite/', 'vite']];
// Vite's license file also lists the dependencies of Vite itself. Only Vite's own
// helper code ends up in the app, so only the core license applies.
const EXCERPTS = {
  vite: {
    until: '# Licenses of bundled dependencies',
    note: 'Auszug: nur die Vite-Kernlizenz. Im Bundle steckt ausschließlich Vite-eigener Hilfscode (modulepreload-polyfill, preload-helper).',
  },
};
const RULE = '-'.repeat(78);

const slash = value => value.replaceAll('\\', '/');
const stripQuery = id => id.replace(/[?#].*$/, '');

/** Maps a bundler module id to the npm package that provides it. */
export function packageForModule(id, root) {
  const clean = slash(stripQuery(id));
  const marker = clean.lastIndexOf('/node_modules/');
  if (marker >= 0) {
    const parts = clean.slice(marker + '/node_modules/'.length).split('/');
    const name = parts[0].startsWith('@') ? parts[0] + '/' + parts[1] : parts[0];
    return {name, dir: clean.slice(0, marker) + '/node_modules/' + name};
  }
  const virtual = clean.replace(/^\0/, '');
  for (const [prefix, name] of VIRTUAL_PACKAGES) {
    if (virtual.startsWith(prefix)) return {name, dir: slash(path.join(root, 'node_modules', name))};
  }
  return null;
}

/** Returns the specifiers of all @import rules in a stylesheet. */
export function cssImports(css) {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...withoutComments.matchAll(/@import\s+(?:url\(\s*)?["']([^"']+)["']/g)].map(match => match[1]);
}

const isBare = specifier => !/^(\.{1,2}\/|\/|[a-z]+:)/i.test(specifier);
const packageName = specifier => {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts[0] + '/' + parts[1] : parts[0];
};

function licenseId(pkg) {
  if (typeof pkg.license === 'string') return pkg.license;
  if (pkg.license?.type) return pkg.license.type;
  if (Array.isArray(pkg.licenses)) return pkg.licenses.map(l => l.type ?? l).join(' OR ');
  return 'nicht angegeben';
}

function source(pkg) {
  const repository = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  const value = (repository ?? pkg.homepage)?.replace(/^git\+/, '').replace(/\.git$/, '');
  // npm shorthand such as "owner/repo" or "github:owner/repo" points to GitHub.
  const shorthand = value?.match(/^(?:github:)?([\w.-]+\/[\w.-]+)$/);
  return shorthand ? 'https://github.com/' + shorthand[1] : value;
}

function readTexts(dir, pattern) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, {withFileTypes: true})
    .filter(entry => entry.isFile() && pattern.test(entry.name))
    .map(entry => entry.name)
    .sort()
    .map(file => ({file, text: readFileSync(path.join(dir, file), 'utf8')}));
}

function excerpt(name, text) {
  const rule = EXCERPTS[name];
  if (!rule) return {text};
  const end = text.indexOf(rule.until);
  return end > 0 ? {text: text.slice(0, end), note: rule.note} : {text};
}

function readManifest(dir) {
  const manifest = path.join(dir, 'package.json');
  return existsSync(manifest) ? JSON.parse(readFileSync(manifest, 'utf8')) : undefined;
}

function packageEntry(name, dir, usage, pkg = readManifest(dir)) {
  if (!pkg) return {key: dir, name, version: '?', license: 'unbekannt', usage, licenses: [], notices: []};
  const licenses = readTexts(dir, LICENSE_FILE).map(item => ({...item, ...excerpt(pkg.name ?? name, item.text)}));
  return {
    key: (pkg.name ?? name) + '@' + pkg.version, name: pkg.name ?? name, version: pkg.version ?? '?', license: licenseId(pkg), source: source(pkg),
    usage, licenses, notices: readTexts(dir, NOTICE_FILE),
  };
}

function vendorEntry(file, root, cssName) {
  const parsed = path.parse(file);
  const sidecars = readTexts(parsed.dir, new RegExp('^' + parsed.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\.(licen[cs]e)(\\.(md|txt))?$', 'i'));
  const version = parsed.name.match(/-(\d+\.\d+\.\d+)$/)?.[1] ?? '?';
  const text = sidecars[0]?.text ?? '';
  return {
    key: file, name: slash(path.relative(root, file)), version,
    license: /^\s*MIT License/.test(text) ? 'MIT' : sidecars.length ? 'siehe Lizenztext' : 'unbekannt',
    usage: 'Datei im Repository, eingebunden über ' + cssName,
    licenses: sidecars.map(item => ({...item, file: slash(path.relative(root, path.join(parsed.dir, item.file)))})), notices: [],
  };
}

/**
 * Builds the notices text.
 * @param {{root:string; moduleIds:string[]; projectNotice?:string; projectLicense?:string}} options
 */
export function createThirdPartyNotices({root, moduleIds, projectNotice, projectLicense}) {
  const entries = new Map();
  const unassigned = [];
  const add = (key, create) => {if (!entries.has(key)) entries.set(key, create());};
  // npm may install identical copies in nested folders; list each version once.
  const addPackage = (name, dir, usage) => {
    const pkg = readManifest(dir);
    add(pkg ? pkg.name + '@' + pkg.version : dir, () => packageEntry(name, dir, usage, pkg));
  };
  const normalizedRoot = slash(path.resolve(root));
  for (const id of moduleIds) {
    const owner = packageForModule(id, root);
    if (owner) {
      const usage = id.includes('/node_modules/') ? 'JavaScript-Bundle' : 'Hilfscode des Build-Werkzeugs im JavaScript-Bundle';
      addPackage(owner.name, owner.dir, usage);
      continue;
    }
    const file = slash(stripQuery(id));
    if (file.startsWith('\0') || !file.startsWith(normalizedRoot + '/')) {unassigned.push(id.replace(/^\0/, '\\0')); continue;}
    if (!file.endsWith('.css') || !existsSync(file)) continue;
    // Tailwind resolves these imports inside PostCSS, outside the module graph.
    const cssName = slash(path.relative(root, file));
    for (const specifier of cssImports(readFileSync(file, 'utf8'))) {
      if (isBare(specifier)) {
        const name = packageName(specifier);
        const dir = slash(path.join(root, 'node_modules', name));
        addPackage(name, dir, 'CSS, eingebunden über ' + cssName);
      } else if (!/^[a-z]+:/i.test(specifier)) {
        const target = slash(path.resolve(path.dirname(file), specifier));
        if (!target.includes('/node_modules/')) add(target, () => vendorEntry(target, root, cssName));
      }
    }
  }
  const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
  const list = [...entries.values()].sort((a, b) => compare(a.name, b.name) || compare(a.version, b.version));
  const missing = list.filter(entry => !entry.licenses.length).map(entry => `${entry.name} ${entry.version} (${entry.license})`);
  const width = Math.max(...list.map(entry => (entry.name + ' ' + entry.version).length));
  const lines = [
    'Baumgedächtnis – Lizenzen und Hinweise',
    '======================================',
    '',
  ];
  if (projectNotice) lines.push(projectNotice.trim(), '');
  lines.push(
    'Diese Datei wird bei jedem Build automatisch erzeugt. Sie nennt alle Pakete',
    'und Dateien Dritter, deren Code im ausgelieferten JavaScript- oder CSS-Bundle',
    'enthalten ist, jeweils mit Version, Lizenzkennung und dem Lizenztext aus dem',
    'Paket. Grundlage sind der Modulgraph des Builds und die @import-Regeln der',
    'eingebundenen CSS-Dateien.',
    '',
    `Enthaltene Pakete und Dateien (${list.length}):`,
    ...list.map(entry => `  ${(entry.name + ' ' + entry.version).padEnd(width)}  ${entry.license}`),
    '',
    'Ohne Lizenztext im Paket:' + (missing.length ? '' : ' keine'),
    ...missing.map(item => '  ' + item + ' – Lizenzkennung laut package.json; der Lizenztext ist im veröffentlichten Paket nicht enthalten.'),
  );
  if (unassigned.length) lines.push('', 'Keinem Paket zugeordnete Module:', ...unassigned.map(id => '  ' + id));
  for (const entry of list) {
    lines.push('', RULE, `${entry.name} ${entry.version}`, `Lizenz: ${entry.license}`, `Einbindung: ${entry.usage}`);
    if (entry.source) lines.push(`Quelle: ${entry.source}`);
    if (!entry.licenses.length) lines.push('', 'Im Paket ist keine Lizenzdatei enthalten.');
    for (const license of entry.licenses) {
      lines.push(`Lizenzdatei: ${license.file}`);
      if (license.note) lines.push(license.note);
      lines.push('', license.text.trimEnd());
    }
    for (const notice of entry.notices) lines.push('', `Hinweisdatei: ${notice.file}`, '', notice.text.trimEnd());
  }
  if (projectLicense) lines.push('', RULE, 'Lizenz von Baumgedächtnis (Datei LICENSE im Quellcode)', '', projectLicense.trimEnd());
  return {text: lines.join('\n') + '\n', entries: list, missing, unassigned};
}

/** Vite plugin that emits THIRD-PARTY-NOTICES.txt next to index.html. */
export function thirdPartyNotices() {
  let root = process.cwd();
  return {
    name: 'third-party-notices',
    apply: 'build',
    configResolved(config) {root = config.root;},
    generateBundle(_options, bundle) {
      const moduleIds = [];
      for (const output of Object.values(bundle)) {
        if (output.type === 'chunk') moduleIds.push(...(output.moduleIds ?? Object.keys(output.modules ?? {})));
      }
      const read = file => existsSync(path.join(root, file)) ? readFileSync(path.join(root, file), 'utf8') : undefined;
      const result = createThirdPartyNotices({root, moduleIds, projectNotice: read('NOTICE'), projectLicense: read('LICENSE')});
      for (const item of result.missing) this.warn(`${NOTICES_FILE}: kein Lizenztext im Paket ${item}`);
      for (const id of result.unassigned) this.warn(`${NOTICES_FILE}: Modul keinem Paket zugeordnet: ${id}`);
      // The byte order mark keeps umlauts readable on servers that send
      // text/plain without a charset (e.g. `vite preview`).
      this.emitFile({type: 'asset', fileName: NOTICES_FILE, source: '\uFEFF' + result.text});
    },
  };
}
