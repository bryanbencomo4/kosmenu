#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PREVIEW = 'gsfxqzvmyzjjgpigrste';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const dir = mkdtempSync(path.join(tmpdir(), 'pgrst-reload-'));
const file = path.join(dir, 'q.sql');
writeFileSync(
  file,
  `
notify pgrst, 'reload schema';
select
  exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='comercios'
      and column_name='assistant_operation_template'
  ) as has_template_col;
`,
  'utf8',
);
const r = spawnSync(
  'npx',
  ['supabase', 'db', 'query', `--remote=${PREVIEW}`, '--yes', '-o', 'json', '-f', file],
  { cwd: root, encoding: 'utf8', shell: true },
);
process.stdout.write(r.stdout || '');
process.stderr.write(r.stderr || '');
rmSync(dir, { recursive: true, force: true });
process.exit(r.status || 0);
