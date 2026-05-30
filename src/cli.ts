#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { convertEslintrcToFlat, type ConversionResult } from './converter.js';

const args = process.argv.slice(2);

const showHelp = () => {
  process.stdout.write(`@shiftkit/eslint-flat-config

Convert a legacy ESLint .eslintrc config to a flat eslint.config.js.

Usage:
  eslint-flat-config [options] [file]
  cat .eslintrc.json | eslint-flat-config
  eslint-flat-config --apply

Options:
  -s, --strict   Exit non-zero if any 'manual' warnings are emitted
  -q, --quiet    Suppress warnings on stderr
      --json     Emit { output, warnings, flags } as JSON to stdout
      --apply    Write eslint.config.js to disk (auto-detects the source)
      --force    With --apply, bypass dirty-tree / overwrite / not-a-repo checks
  -h, --help     Show this help

Default (no --apply): reads the input file (or stdin) and writes the converted
flat config to stdout; warnings go to stderr.
`);
};

interface ParsedArgs {
  strict: boolean;
  quiet: boolean;
  json: boolean;
  apply: boolean;
  force: boolean;
  file: string | null;
}

const parseArgs = (): ParsedArgs => {
  const p: ParsedArgs = { strict: false, quiet: false, json: false, apply: false, force: false, file: null };
  for (const a of args) {
    if (a === '-h' || a === '--help') { showHelp(); process.exit(0); }
    else if (a === '-s' || a === '--strict') p.strict = true;
    else if (a === '-q' || a === '--quiet') p.quiet = true;
    else if (a === '--json') p.json = true;
    else if (a === '--apply' || a === '--write') p.apply = true;
    else if (a === '--force') p.force = true;
    else if (!a.startsWith('-') && p.file === null) p.file = a;
    else { process.stderr.write(`Unknown argument: ${a}\nRun with --help for usage.\n`); process.exit(2); }
  }
  return p;
};

const readStdin = (): Promise<string> =>
  new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (data += c));
    process.stdin.on('end', () => resolve(data));
    process.stdin.on('error', reject);
  });

const ESLINTRC_FILES = [
  '.eslintrc.js',
  '.eslintrc.cjs',
  '.eslintrc.json',
  '.eslintrc.yml',
  '.eslintrc.yaml',
  '.eslintrc',
] as const;

const findEslintrc = (cwd: string): string | null => {
  for (const f of ESLINTRC_FILES) {
    const p = join(cwd, f);
    if (existsSync(p)) return p;
  }
  const pkgPath = join(cwd, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (pkg && typeof pkg === 'object' && 'eslintConfig' in pkg) return pkgPath;
    } catch {
      /* ignore */
    }
  }
  return null;
};

const checkGit = (): { isRepo: boolean; isDirty: boolean } => {
  try {
    execSync('git rev-parse --is-inside-work-tree', { stdio: 'ignore' });
  } catch {
    return { isRepo: false, isDirty: false };
  }
  try {
    const out = execSync('git status --porcelain', { encoding: 'utf8' });
    return { isRepo: true, isDirty: out.trim().length > 0 };
  } catch {
    return { isRepo: true, isDirty: false };
  }
};

const emit = (result: ConversionResult, parsed: ParsedArgs, toStdout: boolean) => {
  if (parsed.json) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return;
  }
  if (toStdout) process.stdout.write(result.output + '\n');
  if (!parsed.quiet && result.warnings.length > 0) {
    process.stderr.write(`\n${result.warnings.length} warning(s):\n`);
    for (const w of result.warnings) process.stderr.write(`  [${w.type}] ${w.message}\n`);
  }
};

const main = async () => {
  const parsed = parseArgs();

  if (parsed.apply) {
    const cwd = process.cwd();
    const src = findEslintrc(cwd);
    if (!src) {
      process.stderr.write(`--apply: no .eslintrc.* or package.json#eslintConfig found in ${cwd}.\n`);
      process.exit(1);
    }
    const git = checkGit();
    if (git.isDirty && !parsed.force) {
      process.stderr.write(`--apply: working tree is dirty. Commit or stash first, or re-run with --force.\n`);
      process.exit(1);
    }
    const target = join(cwd, 'eslint.config.js');
    if (existsSync(target) && !parsed.force) {
      process.stderr.write(`Refusing to overwrite existing eslint.config.js. Re-run with --force.\n`);
      process.exit(1);
    }
    const result = convertEslintrcToFlat(readFileSync(src, 'utf8'));
    if (parsed.strict && result.warnings.some((w) => w.type === 'manual')) {
      process.stderr.write(`--apply --strict: manual warning(s) present; aborting before write.\n`);
      emit(result, parsed, false);
      process.exit(1);
    }
    writeFileSync(target, result.output.endsWith('\n') ? result.output : `${result.output}\n`);
    if (!parsed.json) process.stdout.write(`✓ Wrote ${target}\n`);
    emit(result, parsed, false);
    return;
  }

  const input = parsed.file ? readFileSync(parsed.file, 'utf8') : await readStdin();
  if (!input.trim()) {
    process.stderr.write('No input provided. Pass a file path or pipe via stdin (or use --apply).\n');
    process.exit(2);
  }
  const result = convertEslintrcToFlat(input);
  emit(result, parsed, true);
  if (parsed.strict && result.warnings.some((w) => w.type === 'manual')) process.exit(1);
};

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
