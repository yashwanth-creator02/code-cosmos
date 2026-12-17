import { statSync } from 'fs';

const BUDGET_BYTES = Number(process.env.EXTENSION_SIZE_BUDGET_BYTES ?? 4 * 1024 * 1024);
const WEBVIEW_BUDGET_BYTES = Number(process.env.WEBVIEW_SIZE_BUDGET_BYTES ?? 2 * 1024 * 1024);

const checks = [
  { file: 'out/extension.js', budget: BUDGET_BYTES },
  { file: 'out/webview/main.js', budget: WEBVIEW_BUDGET_BYTES },
];

let failed = false;
for (const { file, budget } of checks) {
  const { size } = statSync(file);
  const mb = (size / 1024 / 1024).toFixed(2);
  const budgetMb = (budget / 1024 / 1024).toFixed(2);
  if (size > budget) {
    console.error(`FAIL ${file}: ${mb} MB exceeds budget ${budgetMb} MB`);
    failed = true;
  } else {
    console.log(`OK   ${file}: ${mb} MB (budget ${budgetMb} MB)`);
  }
}

if (failed) {
  process.exit(1);
}
