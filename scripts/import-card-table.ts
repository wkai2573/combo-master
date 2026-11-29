import { closeSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyDiff } from '../src/data/cardTableDraft';
import type { CardTableData } from '../src/data/cardTableData';
import { hasEffect } from '../src/engine/effects';

const output = fileURLToPath(new URL('../src/data/cardTable.json', import.meta.url));
const source = process.argv[2];
if (!source || process.argv.length !== 3) throw new Error('用法：bun run table <差異檔>');

const input: unknown = JSON.parse(readFileSync(source, 'utf8'));
const { cloudRevision, ...diff } = input && typeof input === 'object' && !Array.isArray(input)
  ? input as Record<string, unknown> : { cloudRevision: undefined };
if (cloudRevision !== undefined && (typeof cloudRevision !== 'string' || !/^[a-f0-9]{64}-[0-9]+$/.test(cloudRevision)))
  throw new Error('共用草稿匯出的版本編號格式不符');
const pending = output + '.import';
const lockPath = output + '.lock';
const lock = openSync(lockPath, 'wx');
try {
  const before = readFileSync(output, 'utf8');
  const baseline = JSON.parse(before) as CardTableData;
  const { table, notes } = applyDiff(baseline, cloudRevision === undefined ? input : diff, { hasEffect });
  if (JSON.stringify(table) !== JSON.stringify(baseline)) {
    if (typeof cloudRevision === 'string') table.cloudPublication = cloudRevision;
    writeFileSync(pending, JSON.stringify(table, null, 2) + '\n', { flag: 'wx' });
    renameSync(pending, output);
    console.log(`已寫入 ${output}`);
  } else {
    console.log('卡表資料無變更');
  }
  for (const note of notes) console.log('注意：' + note);
} finally {
  try {
    rmSync(pending, { force: true });
  } finally {
    closeSync(lock);
    rmSync(lockPath);
  }
}
