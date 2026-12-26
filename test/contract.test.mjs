// The CLI holds no Mailmunch rules of its own, so it must fit the Mailmunch server exactly: every tool, input
// and choice it uses, and the few phrases it reads. test/server.json is the server's own list, copied from it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMMANDS, inCliWords } from '../dist/commands.js';
import { refusal } from '../dist/client.js';

const server = JSON.parse(readFileSync(new URL('./server.json', import.meta.url), 'utf8'));
const tools = new Map(Object.entries(server.tools));
const plain = (s) => s?.anyOf?.find((x) => x.type !== 'null') ?? s;
const TYPES = { text: 'string', id: 'integer', number: 'number', flag: 'boolean', onoff: 'boolean', choice: 'string', ids: 'array', texts: 'array', points: 'array', pairs: 'object' };

for (const c of COMMANDS) {
  test(`${c.path.join(' ')} fits ${c.tool}`, () => {
    const schema = tools.get(c.tool);
    assert.ok(schema, `no tool ${c.tool}`);
    const given = new Set(Object.keys(c.fixed ?? {}));
    if (c.site) given.add('siteId');
    for (const x of [...(c.args ?? []), ...(c.opts ?? [])]) {
      const [a, b] = x.to.split('.');
      given.add(a);
      let p = plain(schema.properties[a]);
      assert.ok(p, `${c.tool} has no input ${a}`);
      if (a === 'buttons') p = { type: 'object', ok: assert.ok(plain(p.additionalProperties).properties[b]) };
      else if (b) p = plain(p.properties[b]);
      assert.ok(p, `${c.tool} has no input ${x.to}`);
      const want = TYPES[x.kind];
      assert.ok(p.type === want || (want === 'number' && p.type === 'integer') || (want === 'integer' && p.type === 'number'), `${x.to} is ${p.type}, the CLI sends ${want}`);
      if (x.choices) for (const v of x.choices) assert.ok(p.enum.includes(v), `${x.to} doesn't take ${v}`);
      if (x.kind === 'texts') assert.equal(p.items.type, 'string');
      if (x.kind === 'ids') assert.ok(['integer', 'number'].includes(p.items.type));
    }
    for (const [k, v] of Object.entries(c.fixed ?? {})) if (schema.properties[k].enum) assert.ok(schema.properties[k].enum.includes(v));
    const missing = (schema.required ?? []).filter((r) => !given.has(r) && !(c.tool === 'send_broadcast' && r === 'when'));
    assert.deepEqual(missing, [], 'required by the server, not given by the CLI');
    assert.equal(!!c.plan, 'confirmationId' in schema.properties, 'plan-then-confirm must match the server');
  });
}

test('a refusal for too little access is recognised', () => {
  const publish = refusal(server.phrases.needsPublish);
  assert.equal(publish.exit, 4, publish.message);
  assert.match(publish.next[0], /--access publish/);
  const draft = refusal(server.phrases.needsDraft);
  assert.equal(draft.exit, 4, draft.message);
  assert.match(draft.next[0], /--access draft/);
});

test("the server's own names never reach the reader", () => {
  assert.equal(inCliWords('Use list_senders, then draft_email with fromEmail.'), 'Use "mailmunch senders list", then "mailmunch emails draft" with --from.');
});
