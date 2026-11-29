// GitHub's web upload keeps files flat, so this places them where Next.js expects
// them before every build (app/ for pages and API routes, lib/ for the engine).
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const places = {
  'page.tsx': 'app/page.tsx',
  'layout.tsx': 'app/layout.tsx',
  'globals.css': 'app/globals.css',
  'run-route.ts': 'app/api/run/route.ts',
  'template-route.ts': 'app/api/template/route.ts',
  'types.ts': 'lib/types.ts',
  'parse.ts': 'lib/parse.ts',
  'classify.ts': 'lib/classify.ts',
  'engine.ts': 'lib/engine.ts',
  'test-engine.ts': 'scripts/test-engine.ts',
};

for (const [src, dest] of Object.entries(places)) {
  if (!existsSync(src)) {
    if (existsSync(dest)) continue;
    console.error(`organize: missing ${src}`);
    process.exit(1);
  }
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(src, dest);
}
console.log('organize: files placed in app/, lib/ and scripts/');
