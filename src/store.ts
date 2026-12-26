// Login tokens. macOS: the login keychain. Linux: the desktop keyring through secret-tool. Anywhere
// that has neither (servers, containers, Windows for now): a file only this user can read, and the
// CLI says so. MAILMUNCH_TOKEN_STORE=file|keychain forces one.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { configDir, readJson, removeFile, serverKey, writeJson } from './config.js';

export interface Login {
  clientId: string;
  redirectUri: string;
  accessToken: string;
  refreshToken: string;
  expiresAt: number;
  scope: string;
}
export type StoreKind = 'keychain' | 'file';

const SERVICE = 'mailmunch-cli';
// Another settings folder is another login, so it gets its own entry.
const account = () => (process.env.MAILMUNCH_CONFIG_DIR ? `${serverKey()} ${createHash('sha256').update(configDir()).digest('hex').slice(0, 10)}` : serverKey());
const fileName = () => `login-token-${serverKey()}.json`;
const markerName = () => `login-store-${serverKey()}.json`;

// The secret always travels on stdin: an argument would show in the process list.
function run(cmd: string, args: string[], input?: string) {
  const r = spawnSync(cmd, args, { input, encoding: 'utf8', timeout: 15_000, stdio: ['pipe', 'pipe', 'ignore'] });
  return { ok: r.status === 0 && !r.error, out: String(r.stdout ?? '').trim() };
}

const mac = {
  get: () => run('/usr/bin/security', ['find-generic-password', '-s', SERVICE, '-a', account(), '-w']),
  set: (v: string) => run('/usr/bin/security', ['-i'], `add-generic-password -U -s "${SERVICE}" -a "${account()}" -l "Mailmunch CLI" -w "${v}"\n`),
  del: () => run('/usr/bin/security', ['delete-generic-password', '-s', SERVICE, '-a', account()]),
};
const linux = {
  get: () => run('secret-tool', ['lookup', 'service', SERVICE, 'account', account()]),
  set: (v: string) => run('secret-tool', ['store', '--label=Mailmunch CLI', 'service', SERVICE, 'account', account()], v),
  del: () => run('secret-tool', ['clear', 'service', SERVICE, 'account', account()]),
};
const system = () => (process.platform === 'darwin' ? mac : process.platform === 'linux' ? linux : null);

const encode = (l: Login) => Buffer.from(JSON.stringify(l)).toString('base64url');
function decode(text: string): Login | null {
  try {
    const l = JSON.parse(Buffer.from(text, 'base64url').toString());
    return l?.refreshToken ? l : null;
  } catch {
    return null;
  }
}

export function saveLogin(l: Login): StoreKind {
  const wanted = process.env.MAILMUNCH_TOKEN_STORE;
  const s = system();
  if (wanted !== 'file' && s) {
    const text = encode(l);
    // Read back: `security -i` can report success without having saved.
    if (s.set(text).ok && s.get().out === text) {
      removeFile(fileName());
      writeJson(markerName(), { store: 'keychain' });
      return 'keychain';
    }
  }
  if (wanted === 'keychain') throw new Error("the system keychain didn't take the login, and MAILMUNCH_TOKEN_STORE=keychain forbids using a file.");
  writeJson(fileName(), l);
  writeJson(markerName(), { store: 'file' });
  return 'file';
}

export const storeKind = (): StoreKind | null => readJson<{ store: StoreKind }>(markerName())?.store ?? null;

export function loadLogin(): Login | null {
  const kind = storeKind();
  if (kind === 'file') {
    const l = readJson<Login>(fileName());
    return l?.refreshToken ? l : null;
  }
  if (kind === 'keychain') return decode(system()?.get().out ?? '');
  return null;
}

export function forgetLogin() {
  if (storeKind() === 'keychain') system()?.del();
  removeFile(fileName());
  removeFile(markerName());
}
