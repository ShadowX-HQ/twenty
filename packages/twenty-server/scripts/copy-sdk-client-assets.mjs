import fs from 'node:fs';
import path from 'node:path';

const serverDir = path.resolve(import.meta.dirname, '..');
const sdkSourceDir = path.resolve(serverDir, '..', 'twenty-client-sdk');
const sdkSourceDistDir = path.join(sdkSourceDir, 'dist');
const sdkTargetDir = path.join(
  serverDir,
  'dist',
  'assets',
  'twenty-client-sdk',
);

if (!fs.existsSync(path.join(sdkSourceDistDir, 'metadata.mjs'))) {
  console.error(
    `Missing built twenty-client-sdk at ${sdkSourceDistDir}. Run "npx nx build twenty-client-sdk" first.`,
  );
  process.exit(1);
}

fs.mkdirSync(sdkTargetDir, { recursive: true });
fs.copyFileSync(
  path.join(sdkSourceDir, 'package.json'),
  path.join(sdkTargetDir, 'package.json'),
);
fs.cpSync(sdkSourceDistDir, path.join(sdkTargetDir, 'dist'), {
  recursive: true,
});
