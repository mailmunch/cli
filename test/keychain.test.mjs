// The Mac keychain, for real, under a made-up server name that is removed again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the login is kept in the Mac keychain, not in a file', { skip: process.platform !== 'darwin' }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'mm-cli-'));
  process.env.MAILMUNCH_CONFIG_DIR = dir;
  process.env.MAILMUNCH_URL = `https://cli-test-${process.pid}.example`;
  process.env.MAILMUNCH_TOKEN_STORE = 'keychain';
  const { saveLogin, loadLogin, forgetLogin } = await import('../dist/store.js');
  t.after(() => (forgetLogin(), rmSync(dir, { recursive: true, force: true })));
  const login = { clientId: 'c', redirectUri: 'r', accessToken: `mmat_${'a'.repeat(43)}`, refreshToken: `mmrt_${'"\\ \n'}${'b'.repeat(43)}`, expiresAt: 1, scope: 'read draft' };
  assert.equal(saveLogin(login), 'keychain');
  assert.deepEqual(loadLogin(), login);
  assert.equal(saveLogin({ ...login, expiresAt: 2 }), 'keychain');
  assert.equal(loadLogin().expiresAt, 2);
  for (const f of readdirSync(dir)) assert.doesNotMatch(readFileSync(join(dir, f), 'utf8'), /mm(at|rt)_/);
  const other = mkdtempSync(join(tmpdir(), 'mm-cli-')); // another settings folder is another login
  process.env.MAILMUNCH_CONFIG_DIR = other;
  assert.equal(saveLogin({ ...login, clientId: 'other' }), 'keychain');
  forgetLogin();
  rmSync(other, { recursive: true });
  process.env.MAILMUNCH_CONFIG_DIR = dir;
  assert.equal(loadLogin().clientId, 'c');
  forgetLogin();
  assert.equal(loadLogin(), null);
});
