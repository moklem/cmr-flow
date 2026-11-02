import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

// Pure layer: must not import the database client or generated Prisma code.
const PURE_LAYER = [
  'lib/audit/**',
  'lib/validation/**',
  'lib/cmr/schema.ts',
  'lib/cmr/fields.ts',
  'lib/cmr/wire.ts',
];

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    'generated/**',
    '.next/**',
    'playwright-report/**',
    'test-results/**',
    'coverage/**',
    'node_modules/**',
    'next-env.d.ts',
  ]),
  {
    // App Router only: there is no pages/ directory for this rule to inspect.
    rules: { '@next/next/no-html-link-for-pages': 'off' },
  },
  {
    files: PURE_LAYER,
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/lib/db', '@/lib/db/*', '@/generated/*', '**/generated/prisma*'],
              message: 'The pure layer must not import the database client or generated Prisma code.',
            },
          ],
        },
      ],
    },
  },
]);
