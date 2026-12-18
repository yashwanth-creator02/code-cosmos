import { execSync } from 'child_process';

const output = execSync('npx --yes @vscode/vsce ls', { encoding: 'utf8' });
const files = output
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean);

const required = ['out/extension.js', 'out/webview/main.js', 'webview/index.html', 'webview/style.css'];
const forbidden = [/^src\//, /^tests\//, /^docs\//, /^scripts\//, /^AGENTS\.md$/, /\.map$/, /^vitest\.config/, /^tsconfig\./];

let failed = false;
for (const file of required) {
  if (!files.includes(file)) {
    console.error(`FAIL package is missing ${file}`);
    failed = true;
  }
}
for (const file of files) {
  if (forbidden.some((pattern) => pattern.test(file))) {
    console.error(`FAIL package should not contain ${file}`);
    failed = true;
  }
}

if (failed) {
  process.exit(1);
}
console.log(`OK   package contains ${files.length} files, all expected exclusions applied`);
