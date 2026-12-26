// Everything the CLI prints goes through here: one JSON document with --json, plain words without it.
// Exit codes are part of the contract with agents and scripts (README, `mailmunch --help`).
export const EXIT = { done: 0, failed: 1, usage: 2, login: 3, access: 4, confirm: 5, waiting: 6, retry: 7 } as const;
export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

export const EXIT_HELP: [number, string][] = [
  [0, 'Done.'],
  [1, 'Mailmunch refused, or something went wrong. The message says what to do.'],
  [2, 'The command was typed wrong, or a choice is missing (such as which site).'],
  [3, 'Not logged in, or the login has ended.'],
  [4, 'This login is not allowed to do that. Log in again with more access.'],
  [5, 'NOTHING HAPPENED YET: this is a plan, waiting for `mailmunch confirm`.'],
  [6, 'Waiting for a person to finish something in their browser.'],
  [7, "Couldn't reach Mailmunch, or it is busy. Try again shortly."],
];

/** An expected failure: a code for programs, a sentence for people, and what to do next. */
export class CliError extends Error {
  constructor(
    public readonly exit: ExitCode,
    public readonly code: string,
    message: string,
    public readonly next: string[] = [],
    public readonly data?: unknown,
  ) {
    super(message);
  }
}

export interface Result {
  status: 'done' | 'needs_confirmation' | 'waiting';
  message: string;
  data?: unknown;
  site?: { id: number; name?: string };
  next?: string[];
}

export const exitFor = (r: Result): ExitCode => (r.status === 'done' ? EXIT.done : r.status === 'waiting' ? EXIT.waiting : EXIT.confirm);

// Last line of defence: a login token must never reach a screen, a log or a chat, whatever put it there.
export const redact = (text: string) => text.replace(/\bmm(at|rt|ac|ak)_[A-Za-z0-9_-]{8,}/g, 'mm$1_[hidden]');

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const label = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();

function cell(v: unknown): string {
  if (v === null || v === undefined) return '-';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (Array.isArray(v)) return v.map((x) => (isObject(x) ? String(x.name ?? x.id ?? JSON.stringify(x)) : cell(x))).join(', ') || '-';
  if (isObject(v)) return JSON.stringify(v);
  return String(v).replace(/\s+/g, ' ');
}

function table(rows: Record<string, unknown>[], indent: string): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => rows.some((r) => cell(r[c]) !== '-' && cell(r[c]).length <= 120));
  const cut = (s: string) => (s.length > 44 ? `${s.slice(0, 43)}…` : s);
  // Ids and addresses are what the next command needs, so they are never shortened.
  const value = (r: Record<string, unknown>, c: string) => (/^(id|email|domain|slot)$/i.test(c) || /^https?:/.test(cell(r[c])) ? cell(r[c]) : cut(cell(r[c])));
  const width = cols.map((c) => Math.max(label(c).length, ...rows.map((r) => value(r, c).length)));
  const line = (cells: string[]) => (indent + cells.map((s, i) => s.padEnd(width[i])).join('  ')).trimEnd();
  return [line(cols.map(label)), ...rows.map((r) => line(cols.map((c) => value(r, c))))].join('\n');
}

export function human(data: unknown, indent = ''): string {
  if (!isObject(data)) return data === undefined ? '' : indent + cell(data);
  const out: string[] = [];
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue;
    if (v === null || v === '') out.push(`${indent}${label(k)}: none`);
    else if (Array.isArray(v) && v.length && v.every(isObject)) out.push(`${indent}${label(k)}:`, table(v as Record<string, unknown>[], `${indent}  `));
    else if (Array.isArray(v)) out.push(`${indent}${label(k)}: ${v.length ? cell(v) : 'none'}`);
    else if (isObject(v)) out.push(`${indent}${label(k)}:`, human(v, `${indent}  `));
    else out.push(`${indent}${label(k)}: ${typeof v === 'string' ? v : cell(v)}`);
  }
  return out.join('\n');
}

const nextLines = (next?: string[]) => (next?.length ? `\nNext:\n${next.map((n) => `  ${n}`).join('\n')}` : '');

export function printResult(r: Result, json: boolean) {
  if (json) return void process.stdout.write(redact(JSON.stringify(r, null, 2)) + '\n');
  const body = r.data === undefined ? '' : human(r.data);
  const site = r.site ? `\nSite: ${r.site.name ? `${r.site.name} (#${r.site.id})` : `#${r.site.id}`}` : '';
  process.stdout.write(redact([r.message + site, body].filter(Boolean).join('\n\n') + nextLines(r.next)) + '\n');
}

export function printError(err: unknown, json: boolean): ExitCode {
  const e = err instanceof CliError ? err : new CliError(EXIT.failed, 'unexpected', `Something went wrong: ${(err as Error)?.message ?? err}`);
  if (json) {
    process.stdout.write(redact(JSON.stringify({ status: 'error', error: { code: e.code, message: e.message }, ...(e.data !== undefined ? { data: e.data } : {}), next: e.next }, null, 2)) + '\n');
  } else {
    const body = e.data === undefined ? '' : `\n\n${human(e.data)}`;
    process.stderr.write(redact(`${e.message}${body}${nextLines(e.next)}`) + '\n');
  }
  return e.exit;
}
