'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { resolveMysqldumpInvocation } = require('../config/backup');

async function main() {
  if (process.platform !== 'win32') {
    throw new Error('Ce test doit être exécuté sur un runner Windows.');
  }

  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'samafacture mysqldump wrapper '));
  const wrapper = path.join(directory, 'fake mysqldump.cmd');

  try {
    await fs.writeFile(
      wrapper,
      '@echo off\r\necho mysqldump-wrapper-ok\r\nexit /b 0\r\n',
      'utf8'
    );

    const invocation = resolveMysqldumpInvocation(wrapper);
    assert.equal(invocation.shell, true);
    assert.equal(invocation.file, '"' + wrapper + '"');

    const child = spawn(invocation.file, ['--host=localhost'], {
      shell: invocation.shell,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });

    const result = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });

    assert.equal(result.code, 0, 'Le wrapper .cmd doit se terminer correctement. stderr: ' + stderr);
    assert.match(stdout, /mysqldump-wrapper-ok/);
    console.log('Windows mysqldump .cmd wrapper with spaces: OK');
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
