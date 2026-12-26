// Words typed after a command -> the tool's inputs, with errors that show the right way.
import { parseArgs } from 'node:util';
import { CliError, EXIT } from './output.js';
import type { Command, Opt } from './commands.js';

export const usage = (c: Command) =>
  ['mailmunch', ...c.path, ...(c.args ?? []).map((a) => (a.kind === 'ids' ? `<${a.name}>...` : a.optional ? `[${a.name}]` : `<${a.name}>`)), ...(c.opts ?? []).filter((x) => x.required).map((x) => `--${x.flag} ${valueWord(x)}`), ...((c.opts ?? []).some((x) => !x.required) ? ['[options]'] : [])].join(' ');

export function valueWord(x: Opt): string {
  if (x.kind === 'flag') return '';
  if (x.value) return x.value;
  if (x.choices) return x.choices.join('|');
  return { id: 'ID', ids: 'ID', number: 'N', onoff: 'on|off', pairs: 'KEY=VALUE', texts: 'TEXT', text: 'TEXT', points: 'TEXT', choice: '' }[x.kind];
}

export const wrong = (message: string, help: string, code = 'wrong_usage') => new CliError(EXIT.usage, code, message, [`${help} --help`]);

/** node's parser, with unknown options explained and the closest real one offered. */
export function parse(argv: string[], options: Record<string, { type: 'string' | 'boolean'; multiple?: boolean; short?: string }>, help: string) {
  try {
    return parseArgs({ args: argv, options, allowPositionals: true, strict: true });
  } catch (e: any) {
    const name = /Unknown option '(-[^']*)'/.exec(e.message)?.[1];
    if (name) {
      const close = nearest(name.replace(/^-+/, ''), Object.keys(options));
      throw wrong(`${name} isn't an option of this command.${close ? ` Did you mean --${close}?` : ''}`, help);
    }
    throw wrong(String(e.message).split('\n')[0].replace(/ <value>/g, ''), help);
  }
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = row[j];
      row[j] = Math.min(up + 1, row[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return row[b.length];
}
export function nearest(word: string, among: string[]): string | null {
  const best = among.map((w) => [w, w.startsWith(word) || word.startsWith(w) || w.includes(word) ? 1 : distance(word, w)] as const).sort((x, y) => x[1] - y[1])[0];
  return best && best[1] <= Math.max(2, Math.floor(word.length / 3)) ? best[0] : null;
}

function whole(text: string, what: string, help: string, min = 0): number {
  if (!/^\d+$/.test(text) || Number(text) < min || !Number.isSafeInteger(Number(text))) throw wrong(`${what} must be a whole number, not "${text}".`, help, 'bad_value');
  return Number(text);
}

function put(out: Record<string, any>, to: string, value: unknown) {
  const [a, b] = to.split('.');
  if (!b) out[a] = value;
  else if (a === 'buttons') for (const [slot, v] of Object.entries(value as Record<string, string>)) ((out.buttons ??= {})[slot] ??= {})[b] = v;
  else (out[a] ??= {})[b] = value;
}

function readOpt(x: Opt, raw: string | string[] | boolean, help: string): unknown {
  const flag = `--${x.flag}`;
  const many = Array.isArray(raw) ? raw : [String(raw)];
  switch (x.kind) {
    case 'flag': return true;
    case 'text': return many[0];
    case 'texts': return many;
    case 'id': return whole(many[0], flag, help, 1);
    case 'number': return whole(many[0], flag, help);
    // "--list 1 --list 2" and "--list 1,2" both read naturally, so both work.
    case 'ids': return many.flatMap((m) => m.split(',')).map((m) => whole(m.trim(), flag, help, 1));
    case 'onoff':
      if (!['on', 'off'].includes(many[0])) throw wrong(`${flag} takes "on" or "off", not "${many[0]}".`, help, 'bad_value');
      return many[0] === 'on';
    case 'choice': {
      const hit = x.choices!.find((c) => c.toLowerCase() === many[0].toLowerCase());
      if (!hit) throw wrong(`${flag} must be one of: ${x.choices!.join(', ')} (got "${many[0]}").`, help, 'bad_value');
      return hit;
    }
    case 'pairs': {
      const pairs = many.map((m) => {
        const at = m.indexOf('=');
        if (at < 1) throw wrong(`${flag} looks like ${valueWord(x)}, not "${m}".`, help, 'bad_value');
        return [m.slice(0, at), m.slice(at + 1)] as const;
      });
      const twice = pairs.find(([k], i) => pairs.findIndex(([other]) => other === k) !== i);
      if (twice) throw wrong(`${flag} was given twice for ${twice[0]}.`, help, 'bad_value');
      return Object.fromEntries(pairs);
    }
    case 'points':
      return many.map((m) => {
        const at = m.indexOf(': ');
        if (at < 1 || !m.slice(at + 2).trim()) throw wrong(`${flag} looks like "TITLE: TEXT", not "${m}".`, help, 'bad_value');
        return { heading: m.slice(0, at).trim(), text: m.slice(at + 2).trim() };
      });
  }
}

export function toolInput(c: Command, argv: string[]): { input: Record<string, any>; site?: string } {
  const help = `mailmunch ${c.path.join(' ')}`;
  const options: Record<string, { type: 'string' | 'boolean'; multiple?: boolean }> = { site: { type: 'string' } };
  for (const x of c.opts ?? []) options[x.flag] = { type: x.kind === 'flag' ? 'boolean' : 'string', multiple: ['ids', 'texts', 'pairs', 'points'].includes(x.kind) };
  const { values, positionals } = parse(argv, options, help);

  const input: Record<string, any> = { ...c.fixed };
  const words = [...positionals];
  for (const a of c.args ?? []) {
    if (!words.length && !a.optional) throw wrong(`Missing <${a.name}>. Usage: ${usage(c)}`, help);
    if (a.kind === 'ids') input[a.to] = words.splice(0).flatMap((w) => w.split(',')).map((w) => whole(w.trim(), `<${a.name}>`, help, 1));
    else if (words.length) input[a.to] = a.kind === 'id' ? whole(words.shift()!, `<${a.name}>`, help, 1) : words.shift();
  }
  if (words.length) throw wrong(`Didn't expect "${words[0]}". Put quotes around text with spaces. Usage: ${usage(c)}`, help);
  for (const x of c.opts ?? []) {
    const raw = values[x.flag] as string | string[] | boolean | undefined;
    if (raw !== undefined) put(input, x.to, readOpt(x, raw, help));
    else if (x.required) throw wrong(`Missing --${x.flag} ${valueWord(x)}. Usage: ${usage(c)}`, help);
  }
  if (c.tool === 'send_broadcast') {
    input.when = input.sendAt ? 'later' : 'now';
    if (input.timezone && !input.sendAt) throw wrong('--timezone goes with --at. Without --at the email would go out now.', help);
    if (input.sendAt && !input.timezone) throw wrong('--at also needs --timezone, such as --timezone America/New_York.', help);
  }
  return { input, site: values.site as string | undefined };
}
