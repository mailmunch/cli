import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fake } from './fake.mjs';

const deletes = {
  delete_item: (a, s) => (a.confirmationId ? (s.deleted = a, { text: `Deleted ${a.kind} #${a.id}.`, data: { deleted: true } }) : { text: 'Plan: permanently delete list "VIP". Nothing has happened yet: call again with this confirmationId.', data: { needsConfirmation: true, confirmationId: 'conf-1', what: 'list "VIP"' } }),
};

test('deleting: a plan first, then the same request once', async (t) => {
  const s = await fake(t, { tools: deletes });
  await s.login();
  const plan = await s.cli('lists', 'delete', '7', '--move-contacts-to', '8', '--json');
  assert.equal(plan.code, 5);
  assert.equal(plan.json.status, 'needs_confirmation');
  assert.equal(plan.json.message, 'NOTHING HAS HAPPENED YET. Plan: permanently delete list "VIP".');
  assert.doesNotMatch(plan.out, /conf-1|confirmationId/);
  assert.equal(s.deleted, undefined);
  assert.equal((await s.cli('confirm', '--json')).json.data.plans.length, 1, 'confirm alone only lists');
  assert.equal(s.deleted, undefined);
  const [a, b] = await Promise.all([s.cli('confirm', plan.json.data.planId), s.cli('confirm', plan.json.data.planId)]);
  assert.deepEqual([a.code, b.code].sort(), [0, 1], 'two at once: only one may do it');
  assert.deepEqual(s.deleted, { siteId: 1, kind: 'list', id: 7, moveContactsToListId: 8, confirmationId: 'conf-1' });
});

test('a plan expires, and dies with the login it was made with', async (t) => {
  const s = await fake(t, { tools: deletes });
  await s.login();
  const id = (await s.cli('lists', 'delete', '7', '--json')).json.data.planId;
  const file = join(s.dir, `plan-${id}.json`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), expiresAt: Date.now() - 1 }));
  assert.equal((await s.cli('confirm', id, '--json')).json.error.code, 'no_such_plan');
  const other = (await s.cli('lists', 'delete', '7', '--json')).json.data.planId;
  await s.login();
  assert.equal((await s.cli('confirm', other, '--json')).json.error.code, 'different_login');
  assert.equal(s.deleted, undefined);
});

test('emails that reach a real inbox are planned here, even when the server would just send them', async (t) => {
  const sent = [];
  const s = await fake(t, { tools: { list_senders: () => ({ text: 'ok', data: { senders: [{ email: 'me@bakery.com', verified: true }, { email: 'new@bakery.com', verified: false }] } }), send_test_email: (a) => (sent.push(a), { text: 'Sent.' }), add_sender: (a) => (sent.push(a), { text: 'Added.' }) } });
  await s.login('draft');
  const a = await s.cli('emails', 'test', '5', '--to', 'me@bakery.com', '--json');
  const b = await s.cli('senders', 'add', 'hi@bakery.com', '--json');
  assert.deepEqual([a.code, b.code, sent.length], [5, 5, 0]);
  const no = await s.cli('emails', 'test', '5', '--to', 'me@bakery.com', '--to', 'new@bakery.com', '--json');
  assert.deepEqual([no.code, no.json.error.code, no.json.next], [1, 'not_a_verified_sender', ['Use one of these: me@bakery.com']]);
  assert.equal((await s.cli('confirm', a.json.data.planId)).code, 0);
  assert.deepEqual(sent, [{ siteId: 1, emailId: 5, to: ['me@bakery.com'] }]);
});

test('options become the right inputs', async (t) => {
  const tools = Object.fromEntries(['add_contact', 'search_contacts', 'edit_form', 'create_landing_page', 'update_form_settings', 'draft_email', 'change_lists', 'send_broadcast'].map((n) => [n, () => ({ text: 'ok', data: {} })]));
  const s = await fake(t, { tools });
  await s.login();
  const input = async (...args) => {
    const r = await s.cli(...args);
    assert.equal(r.code, 0, r.out + r.err);
    return s.calls.at(-1).arguments;
  };
  assert.deepEqual(await input('contacts', 'add', 'a@b.co', '--list', '1', '--list', '2,3', '--tag', 'vip', '--field', 'note=a=b'), { siteId: 1, email: 'a@b.co', listIds: [1, 2, 3], tags: ['vip'], fields: { note: 'a=b' } });
  assert.deepEqual(await input('contacts', 'list', '--status', 'active', '--list', '4'), { siteId: 1, conditions: { status: 'ACTIVE', inListIds: [4] } });
  assert.deepEqual(await input('forms', 'edit', '9', '--button-text', 'form.b=Go', '--button-link', 'form.b=https://x.co/?a=1'), { formId: 9, buttons: { 'form.b': { text: 'Go', url: 'https://x.co/?a=1' } } });
  assert.deepEqual(await input('forms', 'settings', '9', '--mobile', 'off', '--delay', '0'), { formId: 9, showOnMobile: false, delaySeconds: 0 });
  assert.deepEqual(await input('forms', 'settings', '9', '--page-load', 'off', '--page-scroll', 'off', '--exit-intent', 'on'), { formId: 9, showOnPageLoad: false, showOnScroll: false, exitIntent: true });
  // Only what was typed is sent: turning scroll on for a percent, and refusing, are the server's rules.
  assert.deepEqual(await input('forms', 'settings', '9', '--scroll', '40'), { formId: 9, scrollPercent: 40 });
  assert.deepEqual(await input('forms', 'settings', '9', '--exit-intent', 'off'), { formId: 9, exitIntent: false });
  assert.deepEqual((await input('pages', 'create', '--headline', 'Hi', '--feature', 'Fast: Very')).features, [{ heading: 'Fast', text: 'Very' }]);
  assert.deepEqual(await input('--site', '6', 'emails', 'draft', '--subject', 'S', '--heading', 'H', '--paragraph', 'One', '--paragraph', 'Two'), { siteId: 6, subject: 'S', heading: 'H', paragraphs: ['One', 'Two'] });
  assert.deepEqual(await input('lists', 'add', '3', '10', '11'), { action: 'add', listId: 3, contactIds: [10, 11] });
  assert.equal((await input('emails', 'send', '5')).when, 'now');
  assert.deepEqual(await input('emails', 'send', '5', '--at', '2027-01-01 09:00', '--timezone', 'UTC'), { siteId: 1, emailId: 5, when: 'later', sendAt: '2027-01-01 09:00', timezone: 'UTC' });
});

test('form settings: the answer says when it shows, and refusals use this tool\'s own words', async (t) => {
  let answer;
  const s = await fake(t, { tools: { update_form_settings: () => answer } });
  await s.login();
  answer = { text: 'Saved form #9. It is still off. Once switched on, it shows when the visitor is about to leave. The 5 second delay is saved but has no effect while showing on page load is off; showOnPageLoad turns that on.', data: { formId: 9, changed: ['delaySeconds'], display: { shows: 'when the visitor is about to leave', showOnPageLoad: false, delaySeconds: null, exitIntent: true } } };
  let r = await s.cli('forms', 'settings', '9', '--delay', '5');
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /has no effect while showing on page load is off; --page-load turns that on/);
  assert.match(r.out, /shows: when the visitor is about to leave\n\s+show on page load: no\n\s+delay seconds: none/);
  for (const [args, text, says] of [
    [['--scroll', '40', '--page-scroll', 'off'], 'Nothing was saved: scrollPercent says when to show the form on scroll, but showOnScroll is off. Send one or the other.', /--scroll says when .* but --page-scroll is off/],
    [['--exit-intent', 'off'], 'Nothing was saved: this would switch off the last thing that makes the form appear, so visitors would stop seeing it. Keep one on (showOnPageLoad, showOnScroll or exitIntent).', /Keep one on \(--page-load, --page-scroll or --exit-intent\)/],
  ]) {
    answer = { text, isError: true };
    r = await s.cli('forms', 'settings', '9', ...args, '--json');
    assert.equal(r.code, 1);
    assert.match(r.json.error.message, says);
  }
});

test('typing mistakes: exit 2, nothing sent, and the right spelling offered', async (t) => {
  const s = await fake(t);
  await s.login();
  const calls = s.calls.length;
  for (const [args, says] of [
    [['form', 'list'], /Did you mean "forms"/],
    [['forms', 'lst'], /Did you mean "list"/],
    [['contacts', 'add'], /Missing <email>/],
    [['contacts', 'add', 'a@b.co', '--lst', '3'], /Did you mean --list/],
    [['contacts', 'add', 'a@b.co', 'extra'], /Didn't expect "extra"/],
    [['contacts', 'get', 'abc'], /whole number/],
    [['forms', 'create', '--headline', 'x', '--type', 'popper'], /popup, embedded, topbar, slidein/],
    [['forms', 'create', '--type', 'popup'], /Missing --headline/],
    [['forms', 'settings', '1', '--mobile', 'yes'], /"on" or "off"/],
    [['emails', 'send', '5', '--timezone', 'UTC'], /goes with --at/],
    [['emails', 'send', '5', '--at', '2027-01-01 09:00'], /also needs --timezone/],
    [['lists', 'list', '--site', 'abc'], /must be a number/],
  ]) {
    const r = await s.cli(...args, '--json');
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.json.error.message, says);
    assert.ok(r.json.next.length, args.join(' '));
  }
  assert.equal(s.calls.length, calls);
});

test('several sites: it asks for a choice, and remembers it', async (t) => {
  const s = await fake(t, { sites: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], tools: { list_lists: () => ({ text: 'ok', data: {} }) } });
  await s.login();
  const r = await s.cli('lists', 'list', '--json');
  assert.equal(r.code, 2);
  assert.equal(r.json.error.code, 'choose_site');
  assert.equal(r.json.data.sites.length, 2);
  assert.equal((await s.cli('sites', 'use', '9')).code, 1);
  assert.equal((await s.cli('sites', 'use', '2')).code, 0);
  await s.cli('lists', 'list');
  assert.equal(s.calls.at(-1).arguments.siteId, 2);
  await s.run({ MAILMUNCH_SITE: '1' }, 'lists', 'list');
  assert.equal(s.calls.at(-1).arguments.siteId, 1);
});

test('refusals: each kind has its exit code and a next step', async (t) => {
  let answer;
  const s = await fake(t, { tools: { switch_form: () => answer, list_forms: () => ({ text: 'ok', data: {} }) } });
  await s.login();
  answer = { text: 'Not allowed yet: this connection needs publish permission.', isError: true };
  let r = await s.cli('forms', 'on', '4', '--json');
  assert.equal(r.code, 4);
  assert.match(r.json.next[0], /^mailmunch login --access publish/);
  answer = { text: "This can't be done yet: verify it", data: { blockers: ['No sender: use list_senders'] } };
  r = await s.cli('forms', 'on', '4', '--json');
  assert.deepEqual([r.code, r.json.error.code, r.json.data.blockers], [1, 'blocked', ['No sender: use "mailmunch senders list"']]);
  s.status = 429;
  assert.equal((await s.cli('forms', 'list')).code, 7);
  s.status = 503;
  r = await s.cli('forms', 'on', '4', '--json');
  assert.equal(r.code, 7);
  assert.match(r.json.next[0], /may still have gone through/);
  assert.equal((await s.run({ MAILMUNCH_ACCESS_TOKEN: 'x', MAILMUNCH_URL: 'http://127.0.0.1:9' }, 'forms', 'list')).code, 7);
});

test('a list Mailmunch left out is pointed out', async (t) => {
  const s = await fake(t, { tools: { draft_email: () => ({ text: 'Saved.', data: { emailId: 1, listIds: [3] } }) } });
  await s.login();
  const r = await s.cli('emails', 'draft', '--subject', 'S', '--heading', 'H', '--paragraph', 'P', '--list', '3', '--list', '4', '--json');
  assert.match(r.json.message, /WARNING: list #4 isn't on this site/);
});

test('help: every command has it, as text and as data, without a login', async (t) => {
  const s = await fake(t);
  const all = (await s.cli('--help', '--json')).json.data.commands;
  assert.ok(all.length > 60);
  for (const c of all) assert.ok(c.summary && c.usage && c.examples.length, c.command);
  const texts = await Promise.all(['forms create', 'login', 'confirm', 'sites use', 'emails'].map((c) => s.cli(...c.split(' '), '--help')));
  for (const r of texts) assert.equal(r.code, 0);
  assert.match(texts[0].out, /--headline/);
  assert.equal((await s.cli('help', 'forms', 'create')).out, texts[0].out);
  const json = await s.cli('forms', 'create', '--help', '--json');
  assert.deepEqual(json.json.data.commands.map((c) => c.command), ['forms create']);
  assert.equal(s.calls.length, 0);
});

test('a sandbox that may read but not write: work goes on, and saving says what to allow', async (t) => {
  const s = await fake(t, { tools: { ...deletes, list_lists: () => ({ text: 'ok', data: {} }) } });
  await s.login();
  chmodSync(s.dir, 0o500);
  assert.equal((await s.cli('lists', 'list')).code, 0);
  assert.equal((await s.cli('lists', 'delete', '7', '--json')).json.error.code, 'cannot_save');
  s.access.clear(); // the login needs renewing: its one-time token must not be spent if the new one can't be kept
  const r = await s.cli('lists', 'list', '--json');
  assert.equal(r.json.error.code, 'cannot_save');
  assert.match(r.json.next[0], /sandbox/);
  assert.match((await s.cli('login', '--json')).json.next[0], /sandbox/);
  chmodSync(s.dir, 0o700);
  assert.equal((await s.cli('lists', 'list')).code, 0);
});

test('not logged in: every group says how to log in', async (t) => {
  const s = await fake(t);
  for (const args of [['whoami'], ['sites', 'list'], ['lists', 'list'], ['contacts', 'add', 'a@b.co'], ['emails', 'test', '1', '--to', 'a@b.co']]) {
    const r = await s.cli(...args, '--json');
    assert.equal(r.code, 3, args.join(' '));
    assert.match(r.json.next.join(), /mailmunch login.*mailmunch signup/);
  }
  assert.deepEqual(readdirSync(s.dir).filter((f) => f.startsWith('plan-')), []);
});
