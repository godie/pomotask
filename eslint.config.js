import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

const noDirectUseQuery = {
  name: 'convex/react',
  importNames: ['useQuery'],
  message:
    'Use useConvexQueryWhenActive from "@/hooks/useConvexQueryWhenActive" instead of importing useQuery directly from "convex/react".',
}

export default tseslint.config(
  {
    ignores: [
      'dist',
      'coverage',
      'src/routeTree.gen.ts',
      'vite.config.ts',
      'vitest.config.ts',
      'commitlint.config.js',
      'eslint.config.js',
      'convex/_generated/**',
    ],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.strictTypeChecked],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2020,
      globals: globals.browser,
      parserOptions: {
        project: ['./tsconfig.json', './tsconfig.test.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],

      // TypeScript strict rules
      '@typescript-eslint/no-explicit-any': 'error', // BLOCK any type usage
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': ['error', { prefer: 'type-imports' }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',

      // General rules
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      'prefer-const': 'error',
    },
  },
  // Convex backend uses the Node/Convex runtime, not the browser DOM.
  {
    files: ['convex/**/*.ts'],
    languageOptions: {
      globals: globals.node,
      parserOptions: {
        project: ['./tsconfig.convex.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  // Allow Route exports in TanStack Router route files
  {
    files: ['src/routes/**/*.tsx'],
    rules: {
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true, allowExportNames: ['Route'] }],
    },
  },
  // Enforce shared conditional Convex query wrapper across src/
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/hooks/useConvexQueryWhenActive.ts',
      'src/tests/**/*.{ts,tsx}',
      '**/*.test.{ts,tsx}',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [noDirectUseQuery] },
      ],
    },
  },
  // Layer boundaries: see AGENTS.md "Import boundaries".
  {
    files: ['src/components/**/*.{ts,tsx}'],
    ignores: ['src/tests/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [noDirectUseQuery],
        patterns: ['@/db/*', '**/_generated/*'],
      }],
    },
  },
  {
    files: ['src/db/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [noDirectUseQuery],
        patterns: [
          '@/components/*', '@/hooks/*', '@/stores/*', '@/lib/convex',
          '**/_generated/*',
        ],
      }],
    },
  },
  {
    files: ['src/lib/**/*.ts'],
    ignores: ['src/lib/pomodoroRecorder.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [noDirectUseQuery],
        patterns: ['@/components/*', '@/routes/*'],
      }],
    },
  },
  {
    files: ['src/lib/pomodoroRecorder.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [noDirectUseQuery],
        patterns: ['@/db/*', '@/lib/convex', '**/_generated/*'],
      }],
    },
  },
  {
    files: ['src/stores/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [noDirectUseQuery],
        patterns: ['@/db/*', '@/components/*', '**/_generated/*'],
      }],
    },
  },
  {
    files: ['src/types/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        paths: [noDirectUseQuery],
        patterns: [
          '@/components/*', '@/db/*', '@/hooks/*', '@/lib/*',
          '@/routes/*', '@/stores/*', 'convex/*', '**/_generated/*',
        ],
      }],
    },
  },
  // Relax rules for test files (vi.fn mocking requires any)
  {
    files: ['src/tests/**/*.{ts,tsx}', '**/*.test.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/unbound-method': 'off',
      '@typescript-eslint/require-await': 'off',
    },
  },
)
