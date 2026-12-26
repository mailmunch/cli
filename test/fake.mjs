// A pretend Mailmunch in this process: sign-in (OAuth), GraphQL's "who am I" and the MCP endpoint.
// Tests run the real built CLI against it, each with its own settings folder and a file for the login.
import http from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../dist/index.js', import.meta.url));
const token = (kind) => `mm${kind}_${randomBytes(24).toString('base64url')}`;

export async function fake(t, { tools = {}, ttl = 3600, sites = [{ id: 1, name: 'Bakery', domain: 'bakery.com' }], verified = true } = {}) {
  const s = { calls: [], refreshes: 0, revoked: [], access: new Map(), refresh: new Map(), codes: new Map(), clients: new Map(), secrets: [], ttl, status: null, slowRefresh: 0 };
  const issue = (scope, clientId) => {
    const a = token('at'), r = token('rt');
    s.secrets.push(a, r);
    s.access.set(a, scope);
    s.refresh.set(r, { scope, clientId, a });
    return { access_token: a, refresh_token: r, expires_in: s.ttl, scope, token_type: 'Bearer' };
  };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    const send = (status, j) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(j));
    const path = req.url.split('?')[0];
    const bearer = (req.headers.authorization ?? '').replace('Bearer ', '');
    if (path === '/.well-known/oauth-protected-resource') return send(200, { authorization_servers: [s.url] });
    if (path === '/.well-known/oauth-authorization-server') return send(200, { issuer: s.url, authorization_endpoint: `${s.url}/oauth/authorize`, token_endpoint: `${s.url}/token`, registration_endpoint: `${s.url}/register`, revocation_endpoint: `${s.url}/revoke`, authorization_response_iss_parameter_supported: true });
    if (path === '/register') {
      const id = token('cl');
      s.clients.set(id, JSON.parse(body));
      return send(201, { client_id: id });
    }
    if (path === '/token') {
      const p = new URLSearchParams(body);
      if (p.get('grant_type') === 'authorization_code') {
        const c = s.codes.get(p.get('code'));
        s.codes.delete(p.get('code'));
        const ok = c && c.redirect === p.get('redirect_uri') && c.challenge === createHash('sha256').update(p.get('code_verifier')).digest('base64url');
        return ok ? send(200, issue(c.scope, p.get('client_id'))) : send(400, { error: 'invalid_grant' });
      }
      const old = s.refresh.get(p.get('refresh_token'));
      s.refresh.delete(p.get('refresh_token')); // each one works once
      if (!old) return send(400, { error: 'invalid_grant', error_description: 'expired' });
      s.refreshes++;
      s.access.delete(old.a);
      await new Promise((r) => setTimeout(r, s.slowRefresh));
      return send(200, issue(old.scope, old.clientId));
    }
    if (path === '/revoke') {
      s.revoked.push(new URLSearchParams(body).get('token'));
      return send(200, {});
    }
    if (path === '/graphql') {
      const scope = s.access.get(bearer);
      if (!scope) return send(200, { errors: [{ message: 'You must be logged in' }] });
      return send(200, { data: { me: { email: 'owner@bakery.com', isVerified: verified }, currentAppConnection: { scopes: scope.split(' '), siteIds: sites.map((x) => x.id) } } });
    }
    if (path === '/mcp') {
      if (!s.access.has(bearer)) return send(401, { jsonrpc: '2.0', id: null, error: { message: 'Unauthorized' } });
      if (s.status) return send(s.status, { jsonrpc: '2.0', id: null, error: { message: 'Too many requests' } });
      const { params } = JSON.parse(body);
      s.calls.push(params);
      const out = params.name === 'list_sites' && !tools.list_sites ? { text: `${sites.length} site(s).`, data: { sites } } : (await tools[params.name]?.(params.arguments, s)) ?? { text: `No tool ${params.name}`, isError: true };
      const result = { content: [{ type: 'text', text: out.data ? `${out.text}\n\n${JSON.stringify(out.data)}` : out.text }], ...(out.data ? { structuredContent: out.data } : {}), ...(out.isError ? { isError: true } : {}) };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' })}\n\n`);
      return res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: 1, result })}\n\n`);
    }
    send(404, {});
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  s.url = `http://127.0.0.1:${server.address().port}`;
  s.dir = mkdtempSync(join(tmpdir(), 'mm-cli-'));
  t.after(async () => {
    // A login left waiting is a background process: stop it with its own key.
    for (const f of readdirSync(s.dir).filter((x) => x.startsWith('pending-login-'))) {
      const p = JSON.parse(readFileSync(join(s.dir, f), 'utf8'));
      if (p.status === 'waiting') await fetch(`http://127.0.0.1:${p.port}/cancel?key=${p.cancelKey}`).catch(() => {});
    }
    server.closeAllConnections();
    server.close();
    rmSync(s.dir, { recursive: true, force: true });
  });

  /** Runs the built CLI with nobody at the keyboard. Everything it prints is checked for secrets. */
  s.cli = (...args) => s.run({}, ...args);
  s.run = (env, ...args) =>
    new Promise((resolve, reject) => {
      const p = spawn(process.execPath, [CLI, ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: { PATH: process.env.PATH, HOME: s.dir, MAILMUNCH_URL: s.url, MAILMUNCH_CONFIG_DIR: s.dir, MAILMUNCH_TOKEN_STORE: 'file', MAILMUNCH_NO_BROWSER: '1', ...env } });
      let out = '', err = '';
      p.stdout.on('data', (d) => (out += d));
      p.stderr.on('data', (d) => (err += d));
      const timer = setTimeout(() => (p.kill(), reject(new Error(`mailmunch ${args.join(' ')} hung`))), 20_000);
      p.on('close', (code) => {
        clearTimeout(timer);
        const leaked = s.secrets.find((x) => (out + err).includes(x));
        if (leaked) return reject(new Error(`mailmunch ${args.join(' ')} printed a login token`));
        let json;
        try {
          json = JSON.parse(out);
        } catch {
          /* plain text */
        }
        resolve({ code, out, err, json });
      });
    });

  /** The person presses Approve: the browser goes back to the CLI's own address with a code. */
  s.approve = (link, change = {}) => {
    const p = new URL(link).searchParams;
    const code = token('ac');
    s.secrets.push(code);
    s.codes.set(code, { redirect: p.get('redirect_uri'), challenge: p.get('code_challenge'), scope: p.get('scope') });
    const back = new URL(p.get('redirect_uri'));
    for (const [k, v] of Object.entries({ code, state: p.get('state'), iss: s.url, ...change })) back.searchParams.set(k, v);
    return back.toString();
  };
  s.login = async (access = 'publish') => {
    const r = await s.cli('login', '--access', access, '--json');
    await fetch(s.approve(r.json.data.approveLink));
    const done = await s.cli('login', '--wait', '--timeout', '10', '--json');
    if (done.code !== 0) throw new Error(`login failed: ${done.out}`);
    return done;
  };
  return s;
}
