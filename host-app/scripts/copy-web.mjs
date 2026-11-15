import { execSync } from 'node:child_process';
import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const target = join(import.meta.dirname, '..', 'modules', 'huddle-server', 'android', 'src', 'main', 'assets', 'web');

execSync('npm run build', { cwd: root, stdio: 'inherit' });
mkdirSync(target, { recursive: true });
const files = ['public/backdrop.png', 'public/guest.html', 'public/host.html', 'public/style.css', 'public/build/guest.js', 'public/build/host.js'];
for (const file of files) {
  copyFileSync(join(root, file), join(target, file.split('/').at(-1)));
}
copyFileSync(join(root, 'music', 'Sync test clicks.wav'), join(target, 'Sync test clicks.wav'));
for (const font of ['sans-400', 'sans-500', 'sans-600', 'serif-italic']) {
  copyFileSync(join(root, 'public', 'fonts', `${font}.woff2`), join(target, `${font}.woff2`));
}
