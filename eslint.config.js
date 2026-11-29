import tseslint from 'typescript-eslint';

// Lint rules for the client (app/). Besides the usual TypeScript checks they keep the folders layered:
// core/ imports only core/ (no packages, so the rules of the game stay pure and testable anywhere);
// brand/ imports core/ and brand/; platform/ imports core/ and platform/; game/ may import all of them.
// Test files are exempt. Raw HTML in JSX is banned so text from outside is always escaped.
const TEST_FILES = ['**/*.test.ts', '**/*.test.tsx'];

export default tseslint.config(
  { ignores: ['app/dist/**', 'app/static/**', 'node_modules/**'] },
  {
    files: ['app/**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': [
        'error',
        { 'ts-ignore': true, 'ts-expect-error': true, 'ts-nocheck': true, 'ts-check': false },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'JSXAttribute[name.name="dangerouslySetInnerHTML"]',
          message: 'Use JSX text, which escapes by default.',
        },
      ],
      'max-lines': ['error', { max: 300 }],
      'max-lines-per-function': ['error', { max: 60 }],
    },
  },
  {
    files: ['app/src/core/**/*.{ts,tsx}'],
    ignores: TEST_FILES,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^[^./]', message: 'core/ imports only core/ (no packages).' },
            { regex: '(^|/)(brand|platform|game)/', message: 'core/ imports only core/.' },
          ],
        },
      ],
    },
  },
  {
    files: ['app/src/brand/**/*.{ts,tsx}'],
    ignores: TEST_FILES,
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: '(^|/)(platform|game)/', message: 'brand/ may not import platform/ or game/.' }] },
      ],
    },
  },
  {
    files: ['app/src/platform/**/*.{ts,tsx}'],
    ignores: TEST_FILES,
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [{ regex: '(^|/)(brand|game)/', message: 'platform/ may not import brand/ or game/.' }] },
      ],
    },
  },
);
