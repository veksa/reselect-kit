import { build } from 'esbuild';
import path from 'node:path';
for (const engine of ['v1-weakmap', 'v1-lru', 'v2']) {
  await build({
    entryPoints: ['web/page.mjs'],
    bundle: true,
    format: 'esm',
    minify: true,
    target: 'es2022',
    outfile: `web/dist/${engine}.js`,
    define: {
      'process.env.NODE_ENV': '"production"',
      'process.env.PRODUCTS': 'undefined',
      'process.env.EVENTS': 'undefined',
    },
    plugins: [
      {
        name: 'engine',
        setup: (b) =>
          b.onResolve({ filter: /^engine$/ }, () => ({
            path: path.resolve(`web/engine-${engine}.mjs`),
          })),
      },
    ],
    logLevel: 'warning',
  });
}
