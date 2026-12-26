// Where Mailmunch is, and the small files the CLI keeps (never tokens: those are in store.ts).
import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { CliError, EXIT } from './output.js';

export const VERSION = '0.1.0';
export const USER_AGENT = `mailmunch-cli/${VERSION}`;
const PRODUCTION = 'https://mcp.mailmunch.com';

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]']);

/** https, or plain http to this computer only: a login token must never cross a network in the clear. */
export function safeUrl(value: string, what: string): URL {
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    throw new CliError(EXIT.usage, 'bad_address', `${what} is not a web address: ${value}`);
  }
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && LOCAL.has(u.hostname))) {
    throw new CliError(EXIT.usage, 'bad_address', `${what} must start with https:// (got ${value}).`);
  }
  return u;
}

/** MAILMUNCH_URL points the CLI at another Mailmunch server. Each has its own login. */
export function serverUrl(): string {
  return safeUrl(process.env.MAILMUNCH_URL || PRODUCTION, 'MAILMUNCH_URL').origin;
}
export const serverKey = () => new URL(serverUrl()).host.replace(/[^\w.-]/g, '_');

export const configDir = () =>
  process.env.MAILMUNCH_CONFIG_DIR || join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'mailmunch-cli');

export function readJson<T>(name: string): T | null {
  try {
    return JSON.parse(readFileSync(join(configDir(), name), 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Agents often run commands in a sandbox that can read this folder but not write to it. */
export const cannotSave = (e: any) =>
  new CliError(EXIT.failed, 'cannot_save', `This program isn't allowed to write to ${configDir()}, where the Mailmunch CLI keeps its settings (${e?.code ?? e}).`, [
    `If this runs in a sandbox (Codex, for example), allow it to write to ${configDir()}, then run the same command again.`,
    'Or run the command in a normal terminal.',
  ]);

/** Written whole or not at all, and readable only by this user. */
export function writeJson(name: string, value: unknown) {
  const file = join(configDir(), name);
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}`;
  try {
    mkdirSync(configDir(), { recursive: true, mode: 0o700 });
    writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
    renameSync(tmp, file);
  } catch (e) {
    throw cannotSave(e);
  }
}

export function removeFile(name: string): boolean {
  try {
    unlinkSync(join(configDir(), name));
    return true;
  } catch {
    return false;
  }
}

export const listFiles = (prefix: string) => {
  try {
    return readdirSync(configDir()).filter((f) => f.startsWith(prefix) && f.endsWith('.json'));
  } catch {
    return [];
  }
};

export interface Settings {
  site?: { id: number; name?: string };
}
export const settings = () => readJson<Settings>(`settings-${serverKey()}.json`) ?? {};
export const saveSettings = (s: Settings) => writeJson(`settings-${serverKey()}.json`, s);
