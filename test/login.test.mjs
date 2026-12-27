import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fake } from './fake.mjs';

const loginFile = (s) => join(s.dir, readdirSync(s.dir).find((f) => f.startsWith('login-token-')));

test('login: gives the link at once, then waits only when asked, and says who it is', async (t) => {
  const s = await fake(t);
  const r = await s.cli('login', '--json');
  assert.equal(r.code, 6);
  assert.equal(r.json.status, 'waiting');
  const link = new URL(r.json.data.approveLink);
  assert.equal(link.searchParams.get('scope'), 'read draft', 'draft access unless asked for more');
  assert.match(link.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  assert.equal((await s.cli('login', '--wait', '--timeout', '0', '--json')).code, 6);
  await fetch(s.approve(r.json.data.approveLink));
  const done = await s.cli('login', '--wait', '--json');
  assert.equal(done.code, 0);
  assert.equal(done.json.data.email, 'owner@bakery.com');
  assert.equal(done.json.data.access, 'draft');
  assert.deepEqual(done.json.site, { id: 1, name: 'Bakery' }, 'the only site is chosen by itself');
  assert.equal(statSync(loginFile(s)).mode & 0o777, 0o600);
});

test('login: an answer meant for something else is ignored, and the real one still works', async (t) => {
  const s = await fake(t);
  const link = (await s.cli('login', '--json')).json.data.approveLink;
  assert.equal((await fetch(s.approve(link, { state: 'wrong' }))).status, 400);
  assert.equal((await fetch(s.approve(link, { iss: 'https://evil.example' }))).status, 400);
  assert.equal((await fetch(s.approve(link))).status, 200);
  assert.equal((await s.cli('login', '--wait')).code, 0);
});

test('login: Cancel in the browser is reported, not waited for', async (t) => {
  const s = await fake(t);
  const p = new URL((await s.cli('login', '--json')).json.data.approveLink).searchParams;
  await fetch(`${p.get('redirect_uri')}?error=access_denied&state=${p.get('state')}`);
  const r = await s.cli('login', '--wait', '--json');
  assert.equal(r.code, 3);
  assert.match(r.json.error.message, /pressed Cancel/);
});

test('login: starting again stops the older one', async (t) => {
  const s = await fake(t);
  const first = (await s.cli('login', '--json')).json.data.approveLink;
  const second = (await s.cli('login', '--json')).json.data.approveLink;
  await assert.rejects(fetch(s.approve(first)));
  await fetch(s.approve(second));
  assert.equal((await s.cli('login', '--wait')).code, 0);
});

test('login: without a browser, the address is pasted back', async (t) => {
  const s = await fake(t);
  const link = (await s.cli('login', '--no-browser', '--json')).json.data.approveLink;
  for (const bad of ['hello', 'https://evil.example/callback?state=x&code=y', 'http://127.0.0.1:1/other']) assert.equal((await s.cli('login', '--paste', bad)).code, 2, bad);
  assert.equal((await s.cli('login', '--paste', s.approve(link))).code, 0);
});

test('login: a new login ends the one it replaces', async (t) => {
  const s = await fake(t);
  await s.login('draft');
  const before = JSON.parse(readFileSync(loginFile(s), 'utf8')).refreshToken;
  await s.login('publish');
  assert.deepEqual(s.revoked, [before]);
});

test('signup: one link, the sign-up page that goes on to Approve; no password anywhere', async (t) => {
  const s = await fake(t, { verified: false });
  const r = await s.cli('signup', '--json');
  assert.equal(r.code, 6);
  const link = new URL(r.json.data.signupLink);
  assert.equal(link.origin + link.pathname, `${s.url}/users/sign_up`);
  assert.equal(link.searchParams.get('r'), 'mailmunch-cli'); // where the new account came from
  const approve = link.searchParams.get('return_to');
  assert.match(approve, /^\/oauth\/authorize\?/);
  await fetch(s.approve(s.url + approve));
  const done = await s.cli('login', '--wait', '--json');
  assert.equal(done.code, 0);
  assert.equal(done.json.data.emailConfirmed, false);
  assert.match(done.json.next[0], /verify-email/);
  const empty = await fake(t, { sites: [] });
  await empty.login();
  assert.match((await empty.cli('whoami', '--json')).json.next.join(), /mailmunch sites create/);
  assert.equal((await s.cli('login', 'hunter2')).code, 2);
  assert.equal((await s.cli('login', '--password', 'x')).code, 2);
});

test('an expired login renews once, even with commands side by side', async (t) => {
  const s = await fake(t, { ttl: 1, tools: { list_lists: () => ({ text: 'ok', data: { lists: [] } }) } });
  await s.login();
  const refreshes = s.refreshes;
  s.ttl = 3600;
  s.slowRefresh = 400;
  const rs = await Promise.all(Array.from({ length: 5 }, () => s.cli('lists', 'list', '--json')));
  assert.deepEqual(rs.map((r) => r.code), [0, 0, 0, 0, 0]);
  assert.equal(s.refreshes - refreshes, 1);
});

test('a login refused by Mailmunch is renewed, and one that ended says to log in', async (t) => {
  const s = await fake(t, { tools: { list_lists: () => ({ text: 'ok', data: {} }) } });
  await s.login();
  s.access.clear();
  assert.equal((await s.cli('lists', 'list')).code, 0);
  s.access.clear();
  s.refresh.clear();
  const r = await s.cli('lists', 'list', '--json');
  assert.equal(r.code, 3);
  assert.deepEqual(r.json.next, ['mailmunch login']);
});

test('logout ends the login at Mailmunch and here', async (t) => {
  const s = await fake(t);
  await s.login();
  const token = JSON.parse(readFileSync(loginFile(s), 'utf8')).refreshToken;
  assert.equal((await s.cli('logout')).code, 0);
  assert.deepEqual(s.revoked, [token]);
  assert.equal(readdirSync(s.dir).some((f) => f.startsWith('login-token-')), false);
  assert.equal((await s.cli('whoami')).code, 3);
  assert.equal((await s.cli('logout')).code, 0);
});

test('a login never goes over plain http to another computer', async (t) => {
  const s = await fake(t);
  const r = await s.run({ MAILMUNCH_URL: 'http://mailmunch.example' }, 'login', '--json');
  assert.equal(r.code, 2);
  assert.equal(r.json.error.code, 'bad_address');
});

test('settings files hold no login tokens', async (t) => {
  const s = await fake(t);
  await s.login();
  await s.cli('login', '--json'); // a waiting login's file too
  for (const f of readdirSync(s.dir).filter((x) => !x.startsWith('login-token-'))) assert.doesNotMatch(readFileSync(join(s.dir, f), 'utf8'), /mm(at|rt|ac)_/, f);
});
