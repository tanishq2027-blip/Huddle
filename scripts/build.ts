import { build } from 'esbuild';

await build({
  entryPoints: ['client/guest.ts', 'client/host.ts'],
  outdir: 'public/build',
  bundle: true,
  format: 'esm',
  target: 'es2020',
  minify: true,
});
