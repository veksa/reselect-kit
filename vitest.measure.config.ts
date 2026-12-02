import { defineConfig } from 'vitest/config';

// Memory measurements: one forked worker started with `--expose-gc`.
export default defineConfig({
  test: {
    globals: true,
    include: ['src/**/*.measure.ts'],
    pool: 'forks',
    maxWorkers: 1,
    execArgv: ['--expose-gc'],
  },
});
