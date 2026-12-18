import { mergeConfig } from 'vite'
import { defineConfig } from 'vitest/config'
import viteConfig from './vite.config'

/** Vitest extends the same Vite plugins and aliases as `vite.config.ts`. */
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      globals: true,
      watch: false,
      exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'],
      setupFiles: ['./src/tests/setup.ts'],
      coverage: {
        provider: 'v8',
        reporter: ['text', 'json', 'html'],
        include: [
          'src/lib/**/*.ts',
          'src/hooks/**/*.ts',
          'src/stores/**/*.ts',
          'src/db/**/*.ts',
        ],
        exclude: [
          'node_modules/',
          'dist/',
          'src/tests/',
          '**/*.d.ts',
          '**/*.config.*',
          'src/routeTree.gen.ts',
          'src/main.tsx',
          '**/*.spec.ts',
        ],
        thresholds: {
          lines: 75,
          functions: 75,
          branches: 70,
          statements: 75,
        },
      },
    },
  }),
)
