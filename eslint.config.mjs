import { defineConfig, globalIgnores } from 'eslint/config'
import nextVitals from 'eslint-config-next/core-web-vitals'
import nextTs from 'eslint-config-next/typescript'
import i18next from 'eslint-plugin-i18next'

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/ban-ts-comment': 'warn',
      '@typescript-eslint/no-empty-object-type': 'warn',
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': [
        'warn',
        {
          vars: 'all',
          args: 'after-used',
          ignoreRestSiblings: false,
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          destructuredArrayIgnorePattern: '^_',
          caughtErrorsIgnorePattern: '^(_|ignore)',
        },
      ],
    },
  },
  {
    // Interface text goes through next-intl (src/messages), so it can be
    // translated later. Flags words written straight into JSX, and in the
    // props people read: alt text, labels, titles and placeholders.
    files: ['src/app/(frontend)/**/*.tsx', 'src/components/**/*.tsx'],
    plugins: { i18next },
    rules: {
      'i18next/no-literal-string': [
        'error',
        {
          mode: 'jsx-only',
          'jsx-attributes': {
            include: ['alt', 'aria-label', 'title', 'placeholder', 'label', 'legend', 'hint', 'message', 'requiredMessage'],
          },
          // Keys passed to any translator (t, tc, tLib…) and its t.rich-style
          // helpers aren't text. Setting this replaces the defaults, so they're repeated.
          callees: {
            exclude: [
              'i18n(ext)?',
              't\\w*',
              't\\w*\\.(rich|markup|raw|has)',
              'require',
              'addEventListener',
              'removeEventListener',
              'postMessage',
              'getElementById',
              'dispatch',
              'commit',
              'includes',
              'indexOf',
              'endsWith',
              'startsWith',
            ],
          },
        },
      ],
    },
  },
  globalIgnores([
    '.claude/',
    '.next/',
    // Extra dev servers' output (NEXT_DIST_DIR, see DEV_DATA_SWITCH).
    '.next-*/',
    '.open-next/',
    '.wrangler/',
    'next-env.d.ts',
    'cloudflare-env.d.ts',
    'src/payload-types.ts',
    'src/payload-generated-schema.ts',
    'src/migrations/',
    'src/app/(payload)/',
  ]),
])
