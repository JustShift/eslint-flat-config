# @shiftkit/eslint-flat-config

Convert a legacy ESLint `.eslintrc` config to a flat `eslint.config.js`. AST-based, with actionable warnings.

> **Status: early (0.1.x).** The parse → map → emit pipeline, the warning model, and the CLI/API are in place and the common fields are mapped. Full `extends` resolution, per-plugin import rewriting, and `overrides` → `files` splitting are in progress — the converter tells you exactly what it couldn't translate.

Part of [ShiftKit](https://github.com/JustShift) — one focused, AST-based migration tool per migration.

## Install

```bash
npm i -D @shiftkit/eslint-flat-config
# or run without installing:
npx @shiftkit/eslint-flat-config .eslintrc.json
```

## Usage

```bash
# print the flat config to stdout
eslint-flat-config .eslintrc.json

# pipe via stdin
cat .eslintrc.json | eslint-flat-config

# write eslint.config.js to disk (auto-detects the source; refuses on a dirty tree)
eslint-flat-config --apply
```

Options: `--strict` (non-zero exit on manual warnings), `--quiet`, `--json`, `--apply`, `--force`. See `--help`.

## Programmatic API

```ts
import { convertEslintrcToFlat } from '@shiftkit/eslint-flat-config';

const { output, warnings, flags } = convertEslintrcToFlat(eslintrcSource);
```

## What it maps today

| `.eslintrc` field | Flat config |
|---|---|
| `rules`, `settings` | copied verbatim |
| `parserOptions.ecmaVersion` / `sourceType` | hoisted to `languageOptions` |
| `parserOptions` (rest) | `languageOptions.parserOptions` |
| `globals` | `languageOptions.globals` |
| `ignorePatterns` | a top-level `{ ignores: [...] }` entry |
| `noInlineConfig`, `reportUnusedDisableDirectives` | `linterOptions` |
| `root` | dropped (always-root in flat config) |
| `env`, `parser`, `extends`, `plugins`, `overrides` | mapped with a warning pointing at the manual step |

## License

Apache-2.0
