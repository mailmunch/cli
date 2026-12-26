// "Sign in with Mailmunch" (OAuth, PKCE): the same sign-in AI apps use, no CLI-only door.
// The person approves on dashboard.mailmunch.com; the CLI never sees a password.
import { closeSync, mkdirSync, openSync, statSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { CliError, EXIT } from './output.js';
import { USER_AGENT, cannotSave, configDir, safeUrl, serverKey, serverUrl } from './config.js';
import { loadLogin, saveLogin, type Login } from './store.js';

export type Access = 'read' | 'draft' | 'publish';
export const ACCESS: Access[] = ['read', 'draft', 'publish'];
export const ACCESS_NAME: Record<Access, string> = {
  read: 'look only',
  draft: 'look and make drafts',
  publish: 'look, make drafts, send, publish and delete',
};
export const highest = (scope: string): Access => [...ACCESS].reverse().find((a) => scope.split(/\s+/).includes(a)) ?? 'read';

export interface Endpoints {
  authorize: string;
  token: string;
  register: string;
  revoke: string;
  issuer: string;
  dashboard: string;
  graphql: string;
}

const offline = (e: any) =>
  new CliError(EXIT.retry, 'unreachable', `Couldn't reach Mailmunch (${e?.name === 'TimeoutError' ? 'no answer in time' : e?.cause?.code ?? e?.message ?? e}).`, [
    'Check the internet connection, then run the same command again. In a sandbox, allow network access first.',
  ]);

export async function http(url: string, init: RequestInit = {}, timeoutMs = 30_000): Promise<Response> {
  try {
    // Never follow a redirect with a token or a code in hand.
    return await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), ...init, headers: { 'user-agent': USER_AGENT, ...(init.headers as Record<string, string>) } });
  } catch (e) {
    throw offline(e);
  }
}

async function getJson(url: string): Promise<any> {
  const r = await http(url);
  const body: any = await r.json().catch(() => null);
  if (!r.ok || !body) throw new CliError(EXIT.retry, 'unreachable', `Mailmunch isn't answering properly right now (HTTP ${r.status}).`, ['Run the same command again in a minute.']);
  return body;
}

export async function endpoints(): Promise<Endpoints> {
  const resource = await getJson(`${serverUrl()}/.well-known/oauth-protected-resource`);
  const auth = safeUrl(String(resource.authorization_servers?.[0] ?? ''), 'The sign-in address').origin;
  const m = await getJson(`${auth}/.well-known/oauth-authorization-server`);
  for (const k of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint', 'revocation_endpoint']) safeUrl(String(m[k] ?? ''), k);
  return {
    authorize: m.authorization_endpoint,
    token: m.token_endpoint,
    register: m.registration_endpoint,
    revoke: m.revocation_endpoint,
    issuer: m.authorization_response_iss_parameter_supported ? String(m.issuer) : '',
    dashboard: new URL(m.authorization_endpoint).origin,
    graphql: `${auth}/graphql`,
  };
}

const form = (body: Record<string, string>): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams(body),
});

export async function tokenRequest(url: string, body: Record<string, string>): Promise<{ access_token: string; refresh_token: string; expires_in: number; scope: string }> {
  const r = await http(url, form(body));
  const j: any = await r.json().catch(() => ({}));
  if (r.ok && j.access_token) return j;
  if (r.status === 429 || r.status >= 500) throw new CliError(EXIT.retry, 'busy', 'Mailmunch is busy right now.', ['Run the same command again in a minute.']);
  throw new CliError(EXIT.login, 'login_ended', `Mailmunch didn't accept this login: ${j.error_description || j.error || `HTTP ${r.status}`}`, ['mailmunch login']);
}

export async function revokeLogin(l: Login) {
  const e = await endpoints();
  const r = await http(e.revoke, form({ token: l.refreshToken, client_id: l.clientId }));
  if (!r.ok) throw new CliError(EXIT.retry, 'busy', `Mailmunch didn't end the login (HTTP ${r.status}).`, ['mailmunch logout']);
}

const notLoggedIn = () =>
  new CliError(EXIT.login, 'not_logged_in', 'Not logged in to Mailmunch.', ['mailmunch login      (has an account)', 'mailmunch signup     (new to Mailmunch)']);

// Each refresh token works once, and agents run commands side by side: without a lock, two of them
// would both try to renew and the loser would look logged out.
async function withLock<T>(fn: () => Promise<T>): Promise<T> {
  try {
    mkdirSync(configDir(), { recursive: true, mode: 0o700 });
  } catch (e) {
    throw cannotSave(e);
  }
  const file = join(configDir(), `renew-${serverKey()}.lock`);
  const until = Date.now() + 45_000;
  for (;;) {
    try {
      closeSync(openSync(file, 'wx', 0o600));
      break;
    } catch (e: any) {
      if (e?.code !== 'EEXIST') throw cannotSave(e); // before the old token is spent
      try {
        if (Date.now() - statSync(file).mtimeMs > 40_000) unlinkSync(file); // its owner died
      } catch {
        /* just released */
      }
      if (Date.now() > until) throw new CliError(EXIT.retry, 'busy', 'Another mailmunch command is still renewing the login.', ['Run the same command again.']);
      await new Promise((r) => setTimeout(r, 80));
    }
  }
  try {
    return await fn();
  } finally {
    try {
      unlinkSync(file);
    } catch {
      /* already gone */
    }
  }
}

const fresh = (l: Login) => l.expiresAt - Date.now() > 60_000;

/** A working access token. `rejected`: the one Mailmunch just refused, so renew even if it looks fresh. */
export async function accessToken(rejected?: string): Promise<string> {
  const given = process.env.MAILMUNCH_ACCESS_TOKEN;
  if (given) {
    if (rejected) throw new CliError(EXIT.login, 'login_ended', "Mailmunch didn't accept MAILMUNCH_ACCESS_TOKEN (these last an hour).", ['Unset MAILMUNCH_ACCESS_TOKEN and run: mailmunch login']);
    return given;
  }
  const now = loadLogin();
  if (!now) throw notLoggedIn();
  if (fresh(now) && now.accessToken !== rejected) return now.accessToken;
  return withLock(async () => {
    const l = loadLogin(); // another command may have renewed it while we waited
    if (!l) throw notLoggedIn();
    if (fresh(l) && l.accessToken !== rejected) return l.accessToken;
    const e = await endpoints();
    const t = await tokenRequest(e.token, { grant_type: 'refresh_token', refresh_token: l.refreshToken, client_id: l.clientId });
    saveLogin({ ...l, accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000, scope: t.scope });
    return t.access_token;
  });
}

export async function whoIsThis(): Promise<{ email: string | null; emailConfirmed: boolean; access: Access; siteIds: number[]; dashboard: string }> {
  const e = await endpoints();
  const ask = async (token: string) => {
    const r = await http(e.graphql, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ query: 'query CliWhoAmI { me { email isVerified } currentAppConnection { scopes siteIds } }' }),
    });
    return (await r.json().catch(() => ({}))) as any;
  };
  let token = await accessToken();
  let j = await ask(token);
  const ended = () => /logged in/i.test((j.errors ?? []).map((x: any) => x.message).join(' ')) || (!j.errors && j.data && !j.data.currentAppConnection);
  if (ended()) j = await ask((token = await accessToken(token)));
  if (ended()) throw new CliError(EXIT.login, 'login_ended', 'This login has ended.', ['mailmunch login']);
  const c = j.data?.currentAppConnection;
  if (!c) throw new CliError(EXIT.retry, 'busy', "Mailmunch couldn't say who is logged in just now.", ['mailmunch whoami']);
  return { email: j.data.me?.email ?? null, emailConfirmed: !!j.data.me?.isVerified, access: highest((c.scopes ?? []).join(' ')), siteIds: (c.siteIds ?? []).map(Number), dashboard: e.dashboard };
}
