# Changelog

<!--
  Keep an "## Unreleased" section at the top while work accumulates.
  At release time, rename it to "## <version> — <YYYY-MM-DD>" BEFORE tagging —
  the release workflow extracts that exact section for the GitHub Release notes.
-->

## Unreleased

## 0.1.0 — 2026-05-30

- Initial scaffold: AST-based `.eslintrc` → flat `eslint.config.js` converter.
- CLI `eslint-flat-config` (file/stdin, `--apply`, `--strict`, `--quiet`, `--json`, `--force`) and programmatic `convertEslintrcToFlat(source)`.
- Maps `rules`, `settings`, `parserOptions`, `globals`, `ignorePatterns`, `linterOptions`; emits tiered warnings for `env`, `parser`, `extends`, `plugins`, `overrides`, and unmapped fields.
