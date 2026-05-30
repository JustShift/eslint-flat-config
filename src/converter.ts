import * as parser from '@babel/parser';
import _traverse, { type NodePath } from '@babel/traverse';
import _generator from '@babel/generator';
import * as t from '@babel/types';

// Babel ships CJS that interops oddly with NodeNext + strict TS. The runtime
// check picks the callable regardless of how the bundler resolves default.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const traverse: any =
  typeof _traverse === 'function' ? _traverse : (_traverse as unknown as { default: unknown }).default;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const generate: any =
  typeof _generator === 'function' ? _generator : (_generator as unknown as { default: unknown }).default;

export interface Warning {
  type: 'manual' | 'verify' | 'info';
  message: string;
}

export interface ConvertOptions {
  /** Reserved for future output-shape options. */
  format?: boolean;
}

export interface ConversionFlags {
  /** `extends` or `plugins` present — the output uses `@eslint/eslintrc` FlatCompat. */
  needsCompat: boolean;
  hasPlugins: boolean;
  hasOverrides: boolean;
  hasGlobals: boolean;
}

export interface ConversionResult {
  output: string;
  warnings: Warning[];
  flags: ConversionFlags;
}

function emptyFlags(): ConversionFlags {
  return { needsCompat: false, hasPlugins: false, hasOverrides: false, hasGlobals: false };
}

/**
 * Convert a legacy ESLint `.eslintrc` config (JSON, `module.exports`, `export default`,
 * or `package.json#eslintConfig`) into a flat `eslint.config.js`.
 *
 * NOTE: This is the initial skeleton. It establishes the parse → map → emit pipeline,
 * the warning tiers, and the public API, and maps the common fields. Deeper coverage
 * (full `extends` resolution, per-plugin import rewriting, `overrides` → `files` entries)
 * is the mapping work to fill in — each TODO below marks a place to extend.
 */
export function convertEslintrcToFlat(input: string, _options: ConvertOptions = {}): ConversionResult {
  const warnings: Warning[] = [];
  const seen = new Set<string>();
  const warn = (type: Warning['type'], message: string) => {
    const key = `${type}::${message}`;
    if (seen.has(key)) return;
    seen.add(key);
    warnings.push({ type, message });
  };

  const config = extractConfigObject(input);
  if (!config) {
    return {
      output:
        `// Could not find a recognizable ESLint config object.\n` +
        `// Expected JSON, module.exports = {...}, export default {...}, or package.json#eslintConfig.\n\n${input}`,
      warnings: [{ type: 'manual', message: 'Could not detect an ESLint config object in the provided input.' }],
      flags: emptyFlags(),
    };
  }

  const flags = emptyFlags();
  const languageOptions: Record<string, unknown> = {};
  let rules: unknown = undefined;
  let settings: unknown = undefined;
  const ignores: string[] = [];
  const linterOptions: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(config)) {
    switch (key) {
      case 'root':
        warn('info', `'root' is unnecessary in flat config — every flat config file is implicitly root. Dropped.`);
        break;
      case 'parserOptions':
        if (isObject(value)) {
          const po = { ...(value as Record<string, unknown>) };
          if ('ecmaVersion' in po) languageOptions.ecmaVersion = po.ecmaVersion;
          if ('sourceType' in po) languageOptions.sourceType = po.sourceType;
          delete po.ecmaVersion;
          delete po.sourceType;
          if (Object.keys(po).length > 0) languageOptions.parserOptions = po;
        }
        break;
      case 'parser':
        languageOptions.parser = `__IMPORT__${String(value)}`;
        warn('manual', `'parser': "${String(value)}" must be imported as a module in flat config (e.g. import parser from '${String(value)}') and set as languageOptions.parser. A placeholder import was emitted.`);
        break;
      case 'env':
        flags.hasGlobals = true;
        warn('manual', `'env' has no flat-config equivalent. Map each environment to globals from the 'globals' package (e.g. languageOptions.globals: { ...globals.browser }). Run: npm i -D globals`);
        break;
      case 'globals':
        flags.hasGlobals = true;
        languageOptions.globals = value;
        break;
      case 'rules':
        rules = value;
        break;
      case 'settings':
        settings = value;
        break;
      case 'extends':
        flags.needsCompat = true;
        warn('verify', `'extends' (${JSON.stringify(value)}) does not translate 1:1. Shareable configs that ship a flat config can be spread directly; legacy ones need FlatCompat from '@eslint/eslintrc'. Run: npm i -D @eslint/eslintrc`);
        break;
      case 'plugins':
        flags.hasPlugins = true;
        flags.needsCompat = true;
        warn('manual', `'plugins' (${JSON.stringify(value)}) must become explicit imports keyed into the 'plugins' object in flat config, not string names. Import each plugin and reference its rules accordingly.`);
        break;
      case 'overrides':
        flags.hasOverrides = true;
        warn('manual', `'overrides' becomes separate flat-config array entries, each with a 'files' glob. ${Array.isArray(value) ? `${value.length} override block(s)` : 'Override block'} preserved as a TODO — split them into their own entries.`);
        break;
      case 'ignorePatterns':
        if (Array.isArray(value)) ignores.push(...value.map(String));
        else if (typeof value === 'string') ignores.push(value);
        break;
      case 'noInlineConfig':
        linterOptions.noInlineConfig = value;
        break;
      case 'reportUnusedDisableDirectives':
        linterOptions.reportUnusedDisableDirectives = value;
        break;
      default:
        warn('manual', `Unmapped .eslintrc field '${key}' was not converted. Review and migrate it manually.`);
    }
  }

  warn('info', `.eslintignore is not read by flat config. Move its patterns into a top-level { ignores: [...] } entry in eslint.config.js.`);

  const output = render({ languageOptions, rules, settings, ignores, linterOptions, flags });
  return { output, warnings, flags };
}

// ---- input extraction ----

function extractConfigObject(input: string): Record<string, unknown> | null {
  const trimmed = input.trim();
  if (trimmed.startsWith('{')) {
    try {
      const json = JSON.parse(trimmed);
      if (isObject(json)) {
        if ('eslintConfig' in json && isObject(json.eslintConfig)) return json.eslintConfig as Record<string, unknown>;
        return json as Record<string, unknown>;
      }
    } catch {
      // fall through to JS parsing
    }
  }
  return extractFromJs(input);
}

function extractFromJs(input: string): Record<string, unknown> | null {
  let ast: parser.ParseResult<t.File>;
  try {
    ast = parser.parse(input, { sourceType: 'unambiguous', plugins: ['typescript'] });
  } catch {
    return null;
  }
  let found: t.ObjectExpression | null = null;
  const objArg = (node: t.Node | null | undefined): t.ObjectExpression | null =>
    node && t.isObjectExpression(node) ? node : null;

  traverse(ast, {
    AssignmentExpression(path: NodePath<t.AssignmentExpression>) {
      if (found) return;
      const { left, right } = path.node;
      if (
        t.isMemberExpression(left) &&
        t.isIdentifier(left.object, { name: 'module' }) &&
        t.isIdentifier(left.property, { name: 'exports' })
      ) {
        found = objArg(right);
      }
    },
    ExportDefaultDeclaration(path: NodePath<t.ExportDefaultDeclaration>) {
      if (found) return;
      found = objArg(path.node.declaration as t.Node);
    },
  });

  if (!found) return null;
  // Best-effort: evaluate the static object literal to a plain JS value.
  try {
    const code = generate(found).code;
    // eslint-disable-next-line no-new-func
    return Function(`"use strict"; return (${code});`)() as Record<string, unknown>;
  } catch {
    return null;
  }
}

// ---- output rendering ----

function render(parts: {
  languageOptions: Record<string, unknown>;
  rules: unknown;
  settings: unknown;
  ignores: string[];
  linterOptions: Record<string, unknown>;
  flags: ConversionFlags;
}): string {
  const { languageOptions, rules, settings, ignores, linterOptions, flags } = parts;
  const lines: string[] = [];

  if (flags.hasGlobals) lines.push(`import globals from 'globals';`);
  if (flags.needsCompat) {
    lines.push(`import { FlatCompat } from '@eslint/eslintrc';`);
    lines.push(``);
    lines.push(`const compat = new FlatCompat({ baseDirectory: import.meta.dirname });`);
  }
  if (lines.length > 0) lines.push(``);

  lines.push(`export default [`);
  if (ignores.length > 0) {
    lines.push(`  { ignores: ${stringify(ignores, '  ')} },`);
  }

  const main: string[] = [];
  if (Object.keys(languageOptions).length > 0) main.push(`    languageOptions: ${stringify(languageOptions, '    ')},`);
  if (Object.keys(linterOptions).length > 0) main.push(`    linterOptions: ${stringify(linterOptions, '    ')},`);
  if (settings !== undefined) main.push(`    settings: ${stringify(settings, '    ')},`);
  if (rules !== undefined) main.push(`    rules: ${stringify(rules, '    ')},`);
  if (main.length > 0) {
    lines.push(`  {`);
    lines.push(...main);
    lines.push(`  },`);
  }
  lines.push(`];`);

  lines.push(``);
  lines.push(`// Next steps:`);
  lines.push(`// 1. npm i -D eslint@latest`);
  if (flags.hasGlobals) lines.push(`// 2. npm i -D globals  (then spread e.g. ...globals.browser into languageOptions.globals)`);
  if (flags.needsCompat) lines.push(`// 3. npm i -D @eslint/eslintrc  (FlatCompat bridges legacy extends/plugins)`);
  lines.push(`// 4. Delete .eslintrc.* and .eslintignore once the flat config is verified.`);

  // Restore placeholder imports for `parser`.
  return lines.join('\n').replace(/"__IMPORT__([^"]+)"/g, '/* import this module and reference it */ undefined /* $1 */');
}

function stringify(value: unknown, indent: string): string {
  // JSON with the given base indent; good enough for the skeleton (a real
  // pretty-printer that emits single quotes / unquoted keys is follow-up work).
  return JSON.stringify(value, null, 2).replace(/\n/g, `\n${indent}`);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
