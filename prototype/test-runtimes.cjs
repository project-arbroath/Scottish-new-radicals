'use strict';
const { spawnSync } = require('node:child_process');
const { readdirSync } = require('node:fs');
const path = require('node:path');
const files = readdirSync(path.join(__dirname, 'test')).filter(file => file.endsWith('.test.cjs')).map(file => path.join(__dirname, 'test', file));
for (const runtime of ['node20', 'node24']) {
  const executable = path.join(__dirname, 'node_modules', runtime, 'bin', 'node');
  process.stdout.write(`\nChecking ${runtime}\n`);
  const result = spawnSync(executable, ['--test', ...files], { stdio: 'inherit', cwd: __dirname, env: process.env });
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
