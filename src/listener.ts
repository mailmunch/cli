// The part of a login that waits for the browser. It runs as its own background process, so a login
// started by an agent survives that command ending, and `mailmunch login --wait` can pick it up.
// Its PKCE secret stays in this process's memory; the file it writes holds no secrets.
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { endpoints, http, revokeLogin, tokenRequest } from './auth.js';
import { saveSettings, serverKey, writeJson } from './config.js';
import { loadLogin, saveLogin } from './store.js';
import { CliError } from './output.js';
import { pendingName, type PendingLogin } from './pending.js';

const page = (title: string, text: string) =>
  `<!doctype html><meta charset="utf-8"><title>Mailmunch</title><body style="font:16px system-ui;max-width:28rem;margin:15vh auto;padding:0 1rem"><h1 style="font-size:1.4rem">${title}</h1><p>${text}</p></body>`;

async function main() {
  const [access, kind, id] = process.argv.slice(2) as [string, 'login' | 'signup', string];
  const e = await endpoints();
  const verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(16).toString('base64url');
  const cancelKey = randomBytes(16).toString('base64url');
  const server = createServer();
  // A random port also keeps two computers apart: Mailmunch ends an older connection of "the same
  // app", which means the same name and the same return address.
  await new Promise<void>((ok, no) => server.once('error', no).listen(0, '127.0.0.1', () => ok()));
  const port = (server.address() as { port: number }).port;
  const redirectUri = `http://127.0.0.1:${port}/callback`;

  const reg = await http(e.register, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_name: 'Mailmunch CLI', redirect_uris: [redirectUri], token_endpoint_auth_method: 'none' }),
  });
  const client: any = await reg.json().catch(() => ({}));
  if (!reg.ok || !client.client_id) throw new Error(reg.status === 429 ? 'Too many logins were started from this network. Try again in an hour.' : client.error_description || `Mailmunch didn't start the login (HTTP ${reg.status}).`);

  const approve = new URL(e.authorize);
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const scope = access === 'publish' ? 'read draft publish' : access === 'draft' ? 'read draft' : 'read';
  for (const [k, v] of Object.entries({ response_type: 'code', client_id: client.client_id, redirect_uri: redirectUri, scope, state, code_challenge: challenge, code_challenge_method: 'S256' })) approve.searchParams.set(k, v);

  // Setting up a new account takes longer than approving an app.
  const minutes = kind === 'signup' ? 45 : 15;
  // The sign-up page goes on to Approve by itself: once the account is made, or at once for someone
  // already signed in. `r` tells Mailmunch the account came from this tool.
  const signupUrl = `${e.dashboard}/users/sign_up?r=mailmunch-cli&return_to=${encodeURIComponent(approve.pathname + approve.search)}`;
  const pending: PendingLogin = {
    id, kind, status: 'waiting', port, cancelKey, approveUrl: approve.toString(),
    ...(kind === 'signup' ? { signupUrl } : {}),
    expiresAt: Date.now() + minutes * 60_000,
  };
  const finish = (change: Partial<PendingLogin>) => {
    writeJson(pendingName(), { ...pending, ...change });
    server.close();
    setTimeout(() => process.exit(0), 300);
  };
  setTimeout(() => finish({ status: 'failed', error: `Nobody approved the login within ${minutes} minutes.` }), minutes * 60_000);

  let used = false;
  server.on('request', async (req, res) => {
    const url = new URL(req.url || '/', redirectUri);
    const reply = (status: number, title: string, text: string) => res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', connection: 'close' }).end(page(title, text));
    if (url.pathname === '/cancel' && url.searchParams.get('key') === cancelKey) {
      reply(200, 'Cancelled', '');
      server.close();
      return void setTimeout(() => process.exit(0), 100);
    }
    // Any page in the browser can call this address, so a wrong answer is ignored, not fatal.
    if (url.pathname !== '/callback' || url.searchParams.get('state') !== state || used) return void reply(400, 'Not this one', 'This is not the login the Mailmunch CLI is waiting for.');
    if (e.issuer && url.searchParams.has('iss') && url.searchParams.get('iss') !== e.issuer) return void reply(400, 'Not this one', 'This answer did not come from Mailmunch.');
    const code = url.searchParams.get('code');
    if (!code) {
      used = true;
      reply(200, 'Not connected', 'You can close this tab.');
      return finish({ status: 'failed', error: url.searchParams.get('error') === 'access_denied' ? 'The person pressed Cancel on the Mailmunch page.' : "Mailmunch didn't approve the login." });
    }
    used = true;
    try {
      const t = await tokenRequest(e.token, { grant_type: 'authorization_code', code, client_id: client.client_id, redirect_uri: redirectUri, code_verifier: verifier });
      const old = loadLogin();
      saveLogin({ clientId: client.client_id, redirectUri, accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000, scope: t.scope });
      saveSettings({}); // the chosen site may belong to the previous account
      reply(200, 'Mailmunch is connected', 'You can close this tab and go back to your terminal or AI app.');
      if (old) await revokeLogin(old).catch(() => {}); // don't leave the replaced login working
      finish({ status: 'done' });
    } catch (err) {
      const why = err instanceof CliError ? err.message : `The login couldn't be saved on this computer: ${(err as Error).message}`;
      reply(200, 'Not connected', 'Something went wrong. Go back to your terminal or AI app and start the login again.');
      finish({ status: 'failed', error: why });
    }
  });

  writeJson(pendingName(), pending);
  process.send?.({ ready: true }, () => process.disconnect?.());
}

main().catch((e) => {
  const done = () => process.exit(1);
  if (process.send) process.send({ error: e?.message ?? String(e), code: e?.code, exit: e?.exit, next: e?.next }, done);
  else done();
});
