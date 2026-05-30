import { describe, it, expect } from 'vitest';
import { convertEslintrcToFlat } from '../src/converter';

const messages = (warnings: { message: string }[]) => warnings.map((w) => w.message);

describe('convertEslintrcToFlat — input shapes', () => {
  it('parses a JSON .eslintrc', () => {
    const r = convertEslintrcToFlat(JSON.stringify({ rules: { eqeqeq: 'error' } }));
    expect(r.output).toContain('export default [');
    expect(r.output).toContain('"eqeqeq": "error"');
  });

  it('parses module.exports = {...}', () => {
    const r = convertEslintrcToFlat("module.exports = { rules: { semi: ['error', 'always'] } };");
    expect(r.output).toContain('semi');
  });

  it('parses export default {...}', () => {
    const r = convertEslintrcToFlat("export default { rules: { 'no-console': 'warn' } };");
    expect(r.output).toContain('no-console');
  });

  it('reads package.json#eslintConfig', () => {
    const r = convertEslintrcToFlat(JSON.stringify({ name: 'pkg', eslintConfig: { rules: { eqeqeq: 'error' } } }));
    expect(r.output).toContain('eqeqeq');
  });

  it('returns a manual warning for unrecognizable input', () => {
    const r = convertEslintrcToFlat('not a config at all 12345');
    expect(r.warnings.some((w) => w.type === 'manual')).toBe(true);
  });
});

describe('convertEslintrcToFlat — field mapping', () => {
  it('drops root with an info warning', () => {
    const r = convertEslintrcToFlat(JSON.stringify({ root: true, rules: {} }));
    expect(messages(r.warnings).some((m) => m.includes("'root'"))).toBe(true);
  });

  it('moves ecmaVersion/sourceType up to languageOptions', () => {
    const r = convertEslintrcToFlat(JSON.stringify({ parserOptions: { ecmaVersion: 2022, sourceType: 'module' } }));
    expect(r.output).toContain('languageOptions');
    expect(r.output).toContain('"ecmaVersion": 2022');
  });

  it('emits an ignores entry from ignorePatterns', () => {
    const r = convertEslintrcToFlat(JSON.stringify({ ignorePatterns: ['dist', 'coverage'] }));
    expect(r.output).toContain('ignores');
    expect(r.output).toContain('dist');
  });

  it('flags extends as needing FlatCompat', () => {
    const r = convertEslintrcToFlat(JSON.stringify({ extends: ['eslint:recommended'] }));
    expect(r.flags.needsCompat).toBe(true);
    expect(r.output).toContain('FlatCompat');
  });

  it('flags plugins', () => {
    const r = convertEslintrcToFlat(JSON.stringify({ plugins: ['react'] }));
    expect(r.flags.hasPlugins).toBe(true);
  });

  it('flags overrides', () => {
    const r = convertEslintrcToFlat(JSON.stringify({ overrides: [{ files: ['*.ts'], rules: {} }] }));
    expect(r.flags.hasOverrides).toBe(true);
  });

  it('warns on unmapped fields', () => {
    const r = convertEslintrcToFlat(JSON.stringify({ totallyUnknownField: true }));
    expect(messages(r.warnings).some((m) => m.includes('totallyUnknownField'))).toBe(true);
  });
});
