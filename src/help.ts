import { ACCESS_NAME } from './auth.js';
import { COMMANDS, GROUPS, type Command } from './commands.js';
import { usage, valueWord } from './args.js';
import { EXIT_HELP } from './output.js';
import { VERSION } from './config.js';

/** Commands that aren't a single tool call. */
export interface Special {
  name: string;
  usage: string;
  summary: string;
  access?: string;
  options: [string, string][];
  notes?: string[];
  examples: string[];
}
export const SPECIAL: Special[] = [
  {
    name: 'signup', usage: 'mailmunch signup [--access read|draft|publish] [--no-browser]', summary: 'Start a new Mailmunch account. A person finishes it in the browser.',
    options: [['--access LEVEL', 'What this login may do afterwards (default draft).'], ['--no-browser', "Only print the link, don't open it."]],
    notes: [
      'Gives one link. There the person picks a password, accepts the terms and presses Approve, which connects this computer. Then add the website: mailmunch sites create',
      'If they are already signed in to Mailmunch, the link goes straight to Approve for that account. "Use a different account" is on that page.',
      'Never ask the person for their password: it is only ever typed on the Mailmunch page.',
      'At a keyboard it waits. For an agent it returns at once (exit code 6): show the person the link, then run: mailmunch login --wait',
    ],
    examples: ['mailmunch signup', 'mailmunch login --wait'],
  },
  {
    name: 'login', usage: 'mailmunch login [--access read|draft|publish] [--no-browser] | --wait [--timeout SECONDS] | --paste ADDRESS', summary: 'Connect this computer to a Mailmunch account. A person approves it in the browser.',
    options: [
      ['--access LEVEL', `read = ${ACCESS_NAME.read}; draft = ${ACCESS_NAME.draft} (default); publish = ${ACCESS_NAME.publish}.`],
      ['--no-browser', "Only print the link, don't open it."],
      ['--wait', 'Wait for a login or signup already started here.'],
      ['--timeout SECONDS', 'With --wait: how long before giving up for now (default 90). Run it again to keep waiting.'],
      ['--paste ADDRESS', 'For a computer without a browser: see below.'],
    ],
    notes: [
      'At a keyboard it waits for the approval. For an agent it returns at once (exit code 6): show the person the link, then run: mailmunch login --wait',
      'No browser on this computer (a server, SSH)? Open the link on any other device and approve. The browser then lands on an address starting http://127.0.0.1 that fails to load. Copy that whole address and, within a minute, run: mailmunch login --paste "ADDRESS"',
      'Logging in again replaces the login on this computer, for example to give it more access.',
    ],
    examples: ['mailmunch login', 'mailmunch login --access publish', 'mailmunch login --wait'],
  },
  { name: 'logout', usage: 'mailmunch logout', summary: 'End the login on this computer.', options: [], examples: ['mailmunch logout'] },
  { name: 'whoami', usage: 'mailmunch whoami', summary: 'Which account and site this is, what it may do, and whether its email is confirmed.', options: [], examples: ['mailmunch whoami --json'] },
  { name: 'sites list', usage: 'mailmunch sites list', summary: 'The sites this login can work on.', access: 'read', options: [], examples: ['mailmunch sites list'] },
  { name: 'sites use', usage: 'mailmunch sites use <site-id>', summary: 'Choose the site other commands work on.', access: 'read', options: [], notes: ['--site ID on any command, or MAILMUNCH_SITE, overrides it.'], examples: ['mailmunch sites use 3604'] },
  { name: 'confirm', usage: 'mailmunch confirm [<plan-id>]', summary: 'Carry out a plan. Without an id, shows the plans that are waiting.', options: [], notes: ['Show the plan to the account owner first, and run this only after they clearly say yes.', 'A plan lasts 10 minutes and works once.'], examples: ['mailmunch confirm k7f3qd'] },
];

const pad = (rows: [string, string][], indent = '  ') => {
  const w = Math.min(34, Math.max(...rows.map((r) => r[0].length)));
  return rows.map(([a, b]) => (a.length > w ? `${indent}${a}\n${indent}${' '.repeat(w)}  ${b}` : `${indent}${a.padEnd(w)}  ${b}`)).join('\n');
};

const COMMON: [string, string][] = [
  ['--json', 'Print one JSON document instead of text (works on every command, errors too).'],
  ['--site ID', 'Work on this site, just for this command.'],
  ['--help', 'Help for any command or group.'],
];

export const mainHelp = () => `mailmunch ${VERSION}: email marketing from the command line, for people and AI agents.

Usage: mailmunch <command> [options]

Start here
${pad([...SPECIAL.filter((s) => !s.name.startsWith('sites')).map((s): [string, string] => [s.name, s.summary])])}

Work
${pad(GROUPS)}

  Every group: mailmunch <group> --help      Every command: mailmunch <group> <command> --help

Works on every command
${pad(COMMON)}

How a job usually goes
  mailmunch whoami                                          logged in? which site?
  mailmunch login                                           if not (or: mailmunch signup)
  mailmunch lists list                                      find the list id
  mailmunch contacts add sam@example.com --list 12
  mailmunch forms create --type popup --headline "Get 10% off"
  mailmunch emails draft --subject "Hi" --heading "Hello" --paragraph "Some news." --list 12
  mailmunch senders list                                    a verified sender is needed to test or send
  mailmunch emails test 34 --to hello@acme.com              then: mailmunch emails send 34

Nothing goes out by accident
  New forms, pages and emails start as drafts or switched off. Commands that send, publish, switch
  on or off, or delete only print a plan and a plan id (exit code 5). Show the plan to the account
  owner; after a clear yes, run: mailmunch confirm <plan-id>

It never asks questions, so it never hangs. If something is missing it stops and says what to type.
Times ending in Z are UTC.

Exit codes
${pad(EXIT_HELP.map(([n, t]): [string, string] => [String(n), t]))}
`;

const accessLine = (c: Command) =>
  c.plan === true ? 'Needs publish access. Shows a plan first; nothing happens until you confirm it.'
  : c.localPlan ? 'Needs draft access. Shows a plan first; nothing happens until you confirm it.'
  : c.plan === 'live' ? 'Needs draft access. If it is switched on or live, visitors would see the change at once, so that needs publish access and shows a plan first.'
  : `Needs ${c.access} access.`;

export const commandHelp = (c: Command) => {
  const opts: [string, string][] = (c.opts ?? []).map((x) => [`--${x.flag} ${valueWord(x)}`.trim(), `${x.help}${x.required ? ' Required.' : ''}`]);
  return `${c.summary}

Usage: ${usage(c)}

${opts.length ? `Options\n${pad(opts)}\n\n` : ''}${accessLine(c)}${c.notes ? `\n${c.notes}` : ''}
Also: --json${c.site ? ', --site ID' : ''}

Example
  ${c.example}
`;
};

export const specialHelp = (s: Special) => `${s.summary}

Usage: ${s.usage}
${s.options.length ? `\nOptions\n${pad(s.options)}\n` : ''}${s.notes ? `\n${s.notes.join('\n')}\n` : ''}
Example${s.examples.length > 1 ? 's' : ''}
${s.examples.map((e) => `  ${e}`).join('\n')}
`;

export const groupHelp = (group: string) => {
  const mine = SPECIAL.filter((s) => s.name.startsWith(`${group} `)).map((s): [string, string] => [s.usage.replace('mailmunch ', ''), s.summary]);
  const rest = COMMANDS.filter((c) => c.path[0] === group).map((c): [string, string] => [usage(c).replace('mailmunch ', '').replace(/ \[options\]$/, ''), c.summary + (c.plan === true || c.localPlan ? ' Plan first.' : '')]);
  return `${GROUPS.find((g) => g[0] === group)?.[1]}.

${[...mine, ...rest].map(([a, b]) => `  ${a}\n      ${b}`).join('\n')}

"Plan first" means nothing happens until you confirm the plan it prints.
Options and an example for each: mailmunch ${group} <command> --help
`;
};

/** The whole command list as data, for `mailmunch --help --json`. */
export const helpData = (only?: { group?: string; action?: string }) => {
  const match = (name: string) => !only?.group || name === only.group || name === `${only.group} ${only.action ?? ''}`.trim() || (!only.action && name.startsWith(`${only.group} `));
  return {
    version: VERSION,
    commands: [
      ...SPECIAL.filter((s) => match(s.name)).map((s) => ({ command: s.name, summary: s.summary, usage: s.usage, options: s.options.map(([option, help]) => ({ option, help })), notes: s.notes, examples: s.examples })),
      ...COMMANDS.filter((c) => match(c.path.join(' '))).map((c) => ({
        command: c.path.join(' '), summary: c.summary, usage: usage(c), access: c.access, planFirst: c.plan === 'live' ? 'when live' : !!(c.plan || c.localPlan),
        options: (c.opts ?? []).map((x) => ({ option: `--${x.flag}`, value: valueWord(x) || undefined, help: x.help, required: !!x.required, repeatable: ['ids', 'texts', 'pairs', 'points'].includes(x.kind) })), examples: [c.example],
      })),
    ],
    exitCodes: Object.fromEntries(EXIT_HELP),
  };
};
