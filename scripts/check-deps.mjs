#!/usr/bin/env node
/**
 * Static dependency matrix checker for the Mahjong project.
 * Enforces the unidirectional layered architecture defined in docs/ARCHITECTURE.md §2.2
 * and docs/ARCHITECTURE_V2.md §3.1.
 */

import fs from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT_DIR, 'src');

/** @type {Record<string, readonly string[]>} */
const ALLOWED_LAYER_DEPS = {
  core: [],
  protocol: ['core'],
  algo: ['core'],
  rules: ['core', 'algo'],
  engine: ['core', 'algo', 'rules'],
  ai: ['core', 'algo'],
  audio: ['core', 'protocol'],
  session: ['core', 'protocol', 'algo', 'rules', 'engine', 'ai'],
  server: ['core', 'protocol', 'algo', 'rules', 'engine', 'ai'],
  ui: ['core', 'protocol', 'rules', 'session', 'audio'],
};

const NON_UI_LAYERS = new Set([
  'core',
  'protocol',
  'algo',
  'rules',
  'engine',
  'ai',
  'audio',
  'session',
  'server',
]);
const NON_SERVER_LAYERS = new Set([
  'core',
  'protocol',
  'algo',
  'rules',
  'engine',
  'ai',
  'audio',
  'session',
  'ui',
]);
const FORBIDDEN_UI_PACKAGES = new Set(['react', 'react-dom', 'zustand']);
const FORBIDDEN_SERVER_PACKAGES = new Set(['express', 'ws', 'multer']);
const FORBIDDEN_NODE_BUILTINS = new Set([
  ...builtinModules.map((mod) => mod.replace(/^node:/, '').split('/')[0]),
  'fs',
  'http',
  'https',
  'http2',
  'net',
  'path',
  'crypto',
  'child_process',
  'os',
  'stream',
  'url',
  'zlib',
  'events',
  'buffer',
]);
const KNOWN_LAYERS = new Set(Object.keys(ALLOWED_LAYER_DEPS));
const CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

/**
 * Recursively collect source files under a directory.
 * @param {string} dir
 * @returns {string[]}
 */
function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  /** @type {string[]} */
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile() && CODE_EXTENSIONS.has(path.extname(entry.name))) {
      results.push(fullPath);
    }
  }
  return results;
}

/**
 * Determine which architectural layer a file under src/ belongs to.
 * Root UI entry files (src/App.tsx, src/main.tsx) are treated as 'ui'.
 * @param {string} filePath
 * @returns {string | null}
 */
function getLayerForFile(filePath) {
  const rel = path.relative(SRC_DIR, filePath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const parts = rel.split(path.sep);
  if (parts.length === 1) {
    // Top-level files in src/ (e.g. App.tsx, main.tsx) belong to ui layer
    return 'ui';
  }
  const topDir = parts[0];
  return KNOWN_LAYERS.has(topDir) ? topDir : null;
}

const REGEX_PREV_PUNCTS = new Set([
  '(',
  '[',
  '{',
  ',',
  ';',
  ':',
  '?',
  '=',
  '!',
  '&',
  '|',
  '^',
  '~',
  '+',
  '-',
  '*',
  '/',
  '%',
  '<',
  '>',
]);
const REGEX_PREV_KEYWORDS = new Set([
  'return',
  'throw',
  'case',
  'default',
  'in',
  'instanceof',
  'typeof',
  'void',
  'delete',
  'await',
  'yield',
  'else',
  'do',
  'new',
  'of',
]);
const IMPORT_CLAUSE_STOP_KEYWORDS = new Set([
  'import',
  'export',
  'const',
  'let',
  'var',
  'function',
  'class',
  'interface',
  'enum',
  'return',
  'if',
  'for',
  'while',
  'switch',
  'try',
  'throw',
]);

/**
 * @param {string} ch
 * @returns {boolean}
 */
function isIdentStart(ch) {
  const code = ch.charCodeAt(0);
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    ch === '_' ||
    ch === '$' ||
    code > 127
  );
}

/**
 * @param {string} ch
 * @returns {boolean}
 */
function isIdentContinue(ch) {
  const code = ch.charCodeAt(0);
  return isIdentStart(ch) || (code >= 48 && code <= 57);
}

/**
 * @param {{ type: string, value: string } | null} prevToken
 * @returns {boolean}
 */
function canStartRegex(prevToken) {
  if (!prevToken) return true;
  if (prevToken.type === 'punct') return REGEX_PREV_PUNCTS.has(prevToken.value);
  if (prevToken.type === 'ident') return REGEX_PREV_KEYWORDS.has(prevToken.value);
  return false;
}

/**
 * Tokenize JS/TS source code while skipping comments, regex bodies, and template text,
 * preserving accurate 1-based line numbers.
 * @param {string} source
 * @returns {Array<{ type: 'ident' | 'string' | 'punct' | 'number' | 'regex' | 'template', value: string, line: number }>}
 */
function tokenizeSource(source) {
  /** @type {Array<{ type: 'ident' | 'string' | 'punct' | 'number' | 'regex' | 'template', value: string, line: number }>} */
  const tokens = [];
  /** @type {number[]} */
  const templateBraceDepths = [];
  /** @type {{ type: 'ident' | 'string' | 'punct' | 'number' | 'regex' | 'template', value: string, line: number } | null} */
  let lastToken = null;
  let pos = 0;
  let line = 1;
  const len = source.length;

  function scanTemplateText() {
    while (pos < len) {
      const ch = source[pos];
      if (ch === '\\') {
        pos++;
        if (pos < len) {
          if (source[pos] === '\n') line++;
          pos++;
        }
        continue;
      }
      if (ch === '`') {
        pos++;
        return;
      }
      if (ch === '$' && source[pos + 1] === '{') {
        pos += 2;
        templateBraceDepths.push(0);
        return;
      }
      if (ch === '\n') line++;
      pos++;
    }
  }

  /**
   * @param {'ident' | 'string' | 'punct' | 'number' | 'regex' | 'template'} type
   * @param {string} value
   * @param {number} tokLine
   */
  function pushToken(type, value, tokLine) {
    const tok = { type, value, line: tokLine };
    tokens.push(tok);
    lastToken = tok;
  }

  while (pos < len) {
    const ch = source[pos];

    // Whitespace
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\f' || ch === '\v') {
      pos++;
      continue;
    }
    if (ch === '\n') {
      line++;
      pos++;
      continue;
    }

    // Comments & regex literals
    if (ch === '/') {
      const next = source[pos + 1];
      if (next === '/') {
        pos += 2;
        while (pos < len && source[pos] !== '\n') pos++;
        continue;
      }
      if (next === '*') {
        pos += 2;
        while (pos < len && !(source[pos] === '*' && source[pos + 1] === '/')) {
          if (source[pos] === '\n') line++;
          pos++;
        }
        if (pos < len) pos += 2;
        continue;
      }
      if (canStartRegex(lastToken)) {
        const startLine = line;
        pos++;
        let inClass = false;
        while (pos < len) {
          const rch = source[pos];
          if (rch === '\\') {
            pos += 2;
            continue;
          }
          if (rch === '[' && !inClass) {
            inClass = true;
            pos++;
            continue;
          }
          if (rch === ']' && inClass) {
            inClass = false;
            pos++;
            continue;
          }
          if (rch === '/' && !inClass) {
            pos++;
            while (pos < len && /[a-zA-Z]/.test(source[pos])) pos++;
            break;
          }
          if (rch === '\n') {
            line++;
            pos++;
            break;
          }
          pos++;
        }
        lastToken = { type: 'regex', value: '', line: startLine };
        continue;
      }
    }

    // String literals
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      const startLine = line;
      pos++;
      let value = '';
      while (pos < len) {
        const sch = source[pos];
        if (sch === '\\') {
          pos++;
          if (pos < len) {
            if (source[pos] === '\r' && source[pos + 1] === '\n') {
              line++;
              pos += 2;
              continue;
            }
            if (source[pos] === '\n') {
              line++;
              pos++;
              continue;
            }
            value += source[pos];
            pos++;
          }
          continue;
        }
        if (sch === quote) {
          pos++;
          break;
        }
        if (sch === '\n') {
          line++;
          pos++;
          break;
        }
        value += sch;
        pos++;
      }
      pushToken('string', value, startLine);
      continue;
    }

    // Template literals
    if (ch === '`') {
      const startLine = line;
      pos++;
      lastToken = { type: 'template', value: '', line: startLine };
      scanTemplateText();
      continue;
    }

    // Template expression braces
    if (ch === '{') {
      if (templateBraceDepths.length > 0) {
        templateBraceDepths[templateBraceDepths.length - 1]++;
      }
      pushToken('punct', '{', line);
      pos++;
      continue;
    }

    if (ch === '}') {
      if (templateBraceDepths.length > 0) {
        const top = templateBraceDepths[templateBraceDepths.length - 1];
        if (top === 0) {
          templateBraceDepths.pop();
          lastToken = { type: 'template', value: '', line };
          pos++;
          scanTemplateText();
          continue;
        }
        templateBraceDepths[templateBraceDepths.length - 1] = top - 1;
      }
      pushToken('punct', '}', line);
      pos++;
      continue;
    }

    // Identifiers / keywords
    if (isIdentStart(ch)) {
      const startLine = line;
      const start = pos;
      pos++;
      while (pos < len && isIdentContinue(source[pos])) pos++;
      pushToken('ident', source.slice(start, pos), startLine);
      continue;
    }

    // Numbers
    if (ch >= '0' && ch <= '9') {
      const startLine = line;
      const start = pos;
      pos++;
      while (pos < len && /[0-9a-zA-Z_.]/.test(source[pos])) pos++;
      pushToken('number', source.slice(start, pos), startLine);
      continue;
    }

    // Punctuation
    pushToken('punct', ch, line);
    pos++;
  }

  return tokens;
}

/**
 * Extract module specifiers with 1-based line numbers from source code.
 * @param {string} source
 * @returns {Array<{ specifier: string, line: number }>}
 */
function extractSpecifiers(source) {
  const tokens = tokenizeSource(source);
  /** @type {Array<{ specifier: string, line: number }>} */
  const matches = [];

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const prev = i > 0 ? tokens[i - 1] : null;
    const isPropertyAccess = prev?.type === 'punct' && prev.value === '.';

    // 1. Static / side-effect / dynamic import
    if (tok.type === 'ident' && tok.value === 'import' && !isPropertyAccess) {
      const next = tokens[i + 1];
      if (!next) continue;

      // Dynamic import('spec') or import('spec', { ... })
      if (next.type === 'punct' && next.value === '(') {
        const arg = tokens[i + 2];
        const afterArg = tokens[i + 3];
        if (
          arg?.type === 'string' &&
          afterArg?.type === 'punct' &&
          (afterArg.value === ')' || afterArg.value === ',')
        ) {
          matches.push({ specifier: arg.value, line: tok.line });
          i += 3;
        }
        continue;
      }

      // Side-effect import 'spec'
      if (next.type === 'string') {
        matches.push({ specifier: next.value, line: tok.line });
        i += 1;
        continue;
      }

      // Static import [type] <clause> from 'spec'
      let j = i + 1;
      let braceDepth = 0;
      let hasClauseToken = false;
      while (j < tokens.length) {
        const t = tokens[j];
        if (braceDepth === 0 && t.type === 'ident' && t.value === 'from') {
          const specTok = tokens[j + 1];
          if (hasClauseToken && specTok?.type === 'string') {
            matches.push({ specifier: specTok.value, line: tok.line });
            i = j + 1;
          }
          break;
        }

        if (t.type === 'punct') {
          if (t.value === '{') {
            braceDepth++;
            hasClauseToken = true;
            j++;
            continue;
          }
          if (t.value === '}') {
            if (braceDepth === 0) break;
            braceDepth--;
            j++;
            continue;
          }
          if (t.value === ',' || t.value === '*') {
            hasClauseToken = true;
            j++;
            continue;
          }
          break;
        }

        if (t.type === 'ident') {
          if (braceDepth === 0 && IMPORT_CLAUSE_STOP_KEYWORDS.has(t.value)) {
            break;
          }
          hasClauseToken = true;
          j++;
          continue;
        }

        // ES2022 allows string export names inside `{ "foo" as bar }`
        if (t.type === 'string' && braceDepth > 0) {
          j++;
          continue;
        }

        break;
      }
      continue;
    }

    // 2. Re-export: ONLY `export [type] * [as ns] from 'spec'` and `export [type] { ... } from 'spec'`
    if (tok.type === 'ident' && tok.value === 'export' && !isPropertyAccess) {
      let k = i + 1;
      if (tokens[k]?.type === 'ident' && tokens[k].value === 'type') {
        k++;
      }

      const startTok = tokens[k];
      if (!startTok || startTok.type !== 'punct') continue;

      if (startTok.value === '*') {
        k++;
        if (
          tokens[k]?.type === 'ident' &&
          tokens[k].value === 'as' &&
          tokens[k + 1]?.type === 'ident'
        ) {
          k += 2;
        }
        if (tokens[k]?.type === 'ident' && tokens[k].value === 'from' && tokens[k + 1]?.type === 'string') {
          matches.push({ specifier: tokens[k + 1].value, line: tok.line });
          i = k + 1;
        }
        continue;
      }

      if (startTok.value === '{') {
        let braceDepth = 1;
        k++;
        while (k < tokens.length && braceDepth > 0) {
          const t = tokens[k];
          if (t.type === 'punct') {
            if (t.value === '{') braceDepth++;
            else if (t.value === '}') braceDepth--;
            else if (t.value === ';') break;
          }
          k++;
        }
        if (
          braceDepth === 0 &&
          tokens[k]?.type === 'ident' &&
          tokens[k].value === 'from' &&
          tokens[k + 1]?.type === 'string'
        ) {
          matches.push({ specifier: tokens[k + 1].value, line: tok.line });
          i = k + 1;
        }
        continue;
      }

      continue;
    }

    // 3. CommonJS require('spec')
    if (tok.type === 'ident' && tok.value === 'require' && !isPropertyAccess) {
      const open = tokens[i + 1];
      const arg = tokens[i + 2];
      const close = tokens[i + 3];
      if (
        open?.type === 'punct' &&
        open.value === '(' &&
        arg?.type === 'string' &&
        close?.type === 'punct' &&
        close.value === ')'
      ) {
        matches.push({ specifier: arg.value, line: tok.line });
        i += 3;
      }
    }
  }

  return matches;
}

/**
 * Resolve the target layer of an import specifier, or null if external package.
 * @param {string} fromFile
 * @param {string} specifier
 * @returns {string | null}
 */
function resolveTargetLayer(fromFile, specifier) {
  if (specifier.startsWith('.')) {
    const resolved = path.resolve(path.dirname(fromFile), specifier);
    const rel = path.relative(SRC_DIR, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
    const parts = rel.split(path.sep);
    if (KNOWN_LAYERS.has(parts[0])) return parts[0];
    if (parts.length === 1) return 'ui';
    return null;
  }

  // Handle possible src/ or @/ prefix imports
  const normalized = specifier.replace(/^@\//, 'src/');
  if (normalized.startsWith('src/')) {
    const parts = normalized.slice(4).split('/');
    if (KNOWN_LAYERS.has(parts[0])) return parts[0];
    if (parts.length === 1) return 'ui';
    return null;
  }

  return null;
}

/**
 * Extract top-level package name from a bare specifier.
 * @param {string} specifier
 * @returns {string}
 */
function getPackageName(specifier) {
  if (specifier.startsWith('@')) {
    const [scope, name] = specifier.split('/');
    return name ? `${scope}/${name}` : specifier;
  }
  return specifier.split('/')[0];
}

function main() {
  const files = walkFiles(SRC_DIR);
  /** @type {Array<{ file: string, line: number, specifier: string, reason: string }>} */
  const violations = [];

  for (const file of files) {
    const sourceLayer = getLayerForFile(file);
    if (!sourceLayer) continue;

    const content = fs.readFileSync(file, 'utf8');
    const imports = extractSpecifiers(content);
    const relFile = path.relative(ROOT_DIR, file);

    for (const { specifier, line } of imports) {
      if (!specifier.startsWith('.')) {
        const pkg = getPackageName(specifier);

        // 1. Check forbidden UI packages in non-UI layers
        if (NON_UI_LAYERS.has(sourceLayer) && FORBIDDEN_UI_PACKAGES.has(pkg)) {
          violations.push({
            file: relFile,
            line,
            specifier,
            reason: `Layer '${sourceLayer}' must not import UI package '${pkg}'`,
          });
          continue;
        }

        // 2. Check forbidden server packages and Node built-in modules in non-server layers
        if (NON_SERVER_LAYERS.has(sourceLayer)) {
          if (FORBIDDEN_SERVER_PACKAGES.has(pkg)) {
            violations.push({
              file: relFile,
              line,
              specifier,
              reason: `Layer '${sourceLayer}' must not import server package '${pkg}'`,
            });
            continue;
          }
          if (specifier.startsWith('node:') || FORBIDDEN_NODE_BUILTINS.has(pkg)) {
            violations.push({
              file: relFile,
              line,
              specifier,
              reason: `Layer '${sourceLayer}' must not import Node built-in module '${specifier}'`,
            });
            continue;
          }
        }
      }

      // 3. Check cross-layer internal imports
      const targetLayer = resolveTargetLayer(file, specifier);
      if (targetLayer && targetLayer !== sourceLayer) {
        const allowed = ALLOWED_LAYER_DEPS[sourceLayer];
        if (!allowed.includes(targetLayer)) {
          violations.push({
            file: relFile,
            line,
            specifier,
            reason: `Layer '${sourceLayer}' is not allowed to depend on '${targetLayer}' (allowed: [${allowed.join(', ')}])`,
          });
        }
      }
    }
  }

  if (violations.length > 0) {
    console.error(`\n[check:deps] FAILED: Found ${violations.length} dependency violation(s):\n`);
    for (const v of violations) {
      console.error(`  - ${v.file}:${v.line} -> "${v.specifier}"`);
      console.error(`    ${v.reason}`);
    }
    console.error('');
    process.exit(1);
  }

  console.log(`[check:deps] PASSED: Checked ${files.length} file(s), 0 dependency violations.`);
}

main();
