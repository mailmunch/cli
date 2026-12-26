#!/usr/bin/env node
// Mailmunch on the command line. See README.md for use and DESIGN.md for why it is like this.
import { fork, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ACCESS, ACCESS_NAME, http, revokeLogin, whoIsThis, type Access } from './auth.js';
import { nearest, parse, toolInput, wrong } from './args.js';
import { callTool, type ToolReply } from './client.js';
import { COMMANDS, GROUPS, findCommand, inCliWords, type Command } from './commands.js';
import { VERSION, readJson, removeFile, saveSettings, serverUrl, settings } from './config.js';
import { commandHelp, groupHelp, helpData, mainHelp, SPECIAL, specialHelp } from './help.js';
import { pendingName, type PendingLogin } from './pending.js';
import { CliError, EXIT, exitFor, printError, printResult, type Result } from './output.js';
import { allPlans, savePlan, takePlan } from './plans.js';
import { forgetLogin, loadLogin, storeKind } from './store.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const atKeyboard = () => !!process.stdin.isTTY && !!process.stdout.isTTY;

// ------------------------------------------------------------------ sites
interface Site { id: number; name?: string; domain?: string }
const siteLabel = (s: Site) => ({ id: Number(s.id), name: s.name || s.domain || undefined });
const fetchSites = async (): Promise<Site[]> => (await callTool('list_sites', {}, false)).data.sites ?? [];

async function chosenSite(flag?: string): Promise<{ id: number; name?: string }> {
  const asked = flag ?? process.env.MAILMUNCH_SITE;
  const saved = settings().site;
  if (asked !== undefined) {
    if (!/^[1-9]\d*$/.test(asked)) throw wrong(`The site must be a number, not "${asked}".`, 'mailmunch sites');
    return saved?.id === Number(asked) ? saved : { id: Number(asked) };
  }
  if (saved) return saved;
  const sites = await fetchSites();
  if (sites.length === 1) {
    const only = siteLabel(sites[0]);
    try {
      saveSettings({ ...settings(), site: only });
    } catch {
      /* a read-only sandbox: just look it up again next time */
    }
    return only;
  }
  if (!sites.length) throw new CliError(EXIT.failed, 'no_site', "This login can't reach any site yet.", ['mailmunch sites create YOUR-DOMAIN.COM']);
  throw new CliError(EXIT.usage, 'choose_site', `This login reaches ${sites.length} sites. Choose one first.`, ['mailmunch sites use SITE-ID     (or add --site SITE-ID to one command)'], { sites: sites.map(({ id, name, domain }) => ({ id, name, domain })) });
}

async function sitesList(): Promise<Result> {
  const current = settings().site?.id;
  const sites = (await fetchSites()).map((s: any) => ({ id: s.id, name: s.name, domain: s.domain, contacts: s.contacts, forms: s.forms, lists: s.lists, emails: s.emails, inUse: Number(s.id) === current }));
  return { status: 'done', message: `${sites.length} site(s).`, data: { sites }, next: sites.length > 1 && !current ? ['mailmunch sites use SITE-ID'] : [] };
}

async function sitesUse(idText?: string): Promise<Result> {
  if (!idText || !/^[1-9]\d*$/.test(idText)) throw wrong('Give the id of the site. Usage: mailmunch sites use <site-id>', 'mailmunch sites use');
  const site = (await fetchSites()).find((s) => Number(s.id) === Number(idText));
  if (!site) throw new CliError(EXIT.failed, 'no_such_site', `This login can't reach a site #${idText}.`, ['mailmunch sites list']);
  saveSettings({ ...settings(), site: siteLabel(site) });
  return { status: 'done', message: `Using ${site.name || site.domain} from now on.`, site: siteLabel(site) };
}

// ------------------------------------------------------------------ login
function openBrowser(url: string): boolean {
  if (process.env.SSH_CONNECTION || process.env.MAILMUNCH_NO_BROWSER) return false;
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) return false;
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]];
  const child = spawn(cmd as string, args as string[], { stdio: 'ignore', detached: true });
  child.on('error', () => {}); // the link is printed too
  child.unref();
  return true;
}

const pendingLogin = () => readJson<PendingLogin>(pendingName());

async function startWaiting(kind: 'login' | 'signup', access: Access): Promise<PendingLogin> {
  const before = pendingLogin();
  // Ask the older one to stop, by its own key; a process id could belong to something else by now.
  if (before?.status === 'waiting') await http(`http://127.0.0.1:${before.port}/cancel?key=${before.cancelKey}`, {}, 2000).catch(() => {});
  removeFile(pendingName());
  const child = fork(fileURLToPath(new URL('./listener.js', import.meta.url)), [access, kind, String(Date.now())], { detached: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const answer = await new Promise<any>((resolve) => {
    child.once('message', resolve);
    child.once('exit', () => resolve({ error: "The login couldn't be started on this computer." }));
    child.once('error', (e) => resolve({ error: e.message }));
  });
  if (child.connected) child.disconnect();
  child.unref();
  const p = pendingLogin();
  if (answer.error || !p) throw new CliError(answer.exit ?? EXIT.failed, answer.code ?? 'login_not_started', answer.error ?? "The login couldn't be started on this computer.", answer.next?.length ? answer.next : ['Run the same command again.']);
  return p;
}

const PASTE_HELP = 'No browser on this computer? Open the link on another device and approve. Then copy the address the browser lands on (it starts http://127.0.0.1 and fails to load) and, within a minute, run: mailmunch login --paste "ADDRESS"';
const otherServer = (p: PendingLogin) => process.env.MAILMUNCH_URL ? ` (MAILMUNCH_URL is set, so this is ${new URL(p.approveUrl).host}, not the usual Mailmunch.)` : '';

/** The one link the person opens. For a signup it is the sign-up page, which goes on to Approve by itself. */
const linkOf = (p: PendingLogin) => p.signupUrl ?? p.approveUrl;

/** What someone at the keyboard reads while the login waits. Agents get waitingResult instead. */
function waitingText(p: PendingLogin, opened: boolean): string {
  const todo = p.kind === 'signup' ? 'Create your account and press Approve.' : 'Sign in and press Approve.';
  return `${opened ? 'Opened Mailmunch in your browser.' : 'Open this link in a browser.'} ${todo}${otherServer(p)}

  ${linkOf(p)}

${p.kind === 'signup' ? 'Already signed in to Mailmunch there? It goes straight to Approve, where you can also use a different account.\n\n' : ''}${opened ? '' : `${PASTE_HELP}\n\n`}Waiting for you to approve. (Ctrl-C stops waiting; "mailmunch login --wait" picks it up again.)
`;
}

function waitingResult(p: PendingLogin, opened = true): Result {
  const message = p.kind === 'signup'
    ? 'Waiting for a person. They open the link, create the account (they choose the password and accept the terms there) and press Approve. If they are already signed in to Mailmunch, it goes straight to Approve for that account; "Use a different account" is on that page.'
    : 'Waiting for a person. They open the link, sign in to Mailmunch and press Approve.';
  const data = { [p.kind === 'signup' ? 'signupLink' : 'approveLink']: linkOf(p), ...(opened ? {} : { noBrowserHere: PASTE_HELP }) };
  return { status: 'waiting', message: message + otherServer(p), data, next: ['mailmunch login --wait     (after showing them the link; run it again if it says still waiting)'] };
}

async function waitForLogin(seconds: number): Promise<Result> {
  const until = Date.now() + seconds * 1000;
  for (;;) {
    const p = pendingLogin();
    if (!p) {
      if (loadLogin()) return loggedIn('Already logged in.');
      throw new CliError(EXIT.login, 'no_login_started', 'No login is waiting on this computer.', ['mailmunch login']);
    }
    if (p.status === 'done') return finishedLogin(p);
    const died = p.status === 'waiting' && (p.expiresAt < Date.now() || !(await listening(p)));
    if (p.status === 'failed' || (died && pendingLogin()?.status === 'waiting')) {
      removeFile(pendingName());
      throw new CliError(EXIT.login, 'login_failed', p.error ?? 'The login stopped before it was approved.', [`mailmunch ${p.kind === 'signup' ? 'login     (if the account was created)' : 'login'}`]);
    }
    if (Date.now() >= until) return { ...waitingResult(p), message: `Still waiting. ${waitingResult(p).message}` };
    await sleep(700);
  }
}

const listening = (p: PendingLogin) => http(`http://127.0.0.1:${p.port}/alive`, {}, 3000).then(() => true, () => false);

function finishedLogin(p: PendingLogin): Promise<Result> {
  removeFile(pendingName());
  return loggedIn(p.kind === 'signup' ? 'Connected to the account below. If that is not the one you meant, run mailmunch login again and pick "Use a different account" on the Approve page.' : 'Logged in.');
}

async function loggedIn(message: string): Promise<Result> {
  const r = await whoami();
  return { ...r, message };
}

async function login(argv: string[], kind: 'login' | 'signup', json: boolean): Promise<Result> {
  const { values: v, positionals } = parse(argv, { access: { type: 'string' }, 'no-browser': { type: 'boolean' }, ...(kind === 'login' ? { wait: { type: 'boolean' }, timeout: { type: 'string' }, paste: { type: 'string' } } : {}) }, `mailmunch ${kind}`) as { values: Record<string, any>; positionals: string[] };
  if (positionals.length) throw wrong(`Didn't expect "${positionals[0]}". Mailmunch passwords and codes are never typed here.`, `mailmunch ${kind}`);
  const seconds = v.timeout === undefined ? 90 : Number(v.timeout);
  if (!(seconds >= 0 && seconds <= 3600)) throw wrong('--timeout is a number of seconds, up to 3600.', 'mailmunch login');
  if (v.paste !== undefined) return paste(v.paste);
  if (v.wait) return waitForLogin(seconds);
  const access = (v.access ?? 'draft') as Access;
  if (!ACCESS.includes(access)) throw wrong(`--access must be one of: ${ACCESS.join(', ')} (got "${v.access}").`, `mailmunch ${kind}`);

  const p = await startWaiting(kind, access);
  const opened = !v['no-browser'] && openBrowser(linkOf(p));
  const r = waitingResult(p, opened);
  if (opened) r.message = `Opened the link in the browser. ${r.message}`;
  if (json || !atKeyboard()) return r;
  process.stdout.write(waitingText(p, opened));
  return waitForLogin((p.expiresAt - Date.now()) / 1000 + 5);
}

/** The approval, carried over by hand from another device's address bar to the process waiting here. */
async function paste(address: string): Promise<Result> {
  const p = pendingLogin();
  if (!p || p.status !== 'waiting') throw new CliError(EXIT.login, 'no_login_started', 'No login is waiting on this computer.', ['mailmunch login --no-browser']);
  let u: URL | null = null;
  try {
    u = new URL(address.trim());
  } catch {
    /* handled below */
  }
  if (!u || u.hostname !== '127.0.0.1' || u.pathname !== '/callback' || !u.searchParams.get('state')) throw wrong('That is not the address the browser landed on. It starts with http://127.0.0.1 and has "code=" in it.', 'mailmunch login', 'bad_value');
  if (Number(u.port) !== p.port) throw new CliError(EXIT.login, 'old_login', 'That address belongs to an earlier login.', ['mailmunch login --no-browser     (and use the new link)']);
  const r = await http(`http://127.0.0.1:${p.port}/callback${u.search}`, {}, 40_000);
  if (r.status === 400) throw wrong('That address does not match the login waiting here. Copy the whole address.', 'mailmunch login', 'bad_value');
  return waitForLogin(20);
}

async function logout(): Promise<Result> {
  const l = loadLogin();
  if (!l) return { status: 'done', message: 'This computer was not logged in.' };
  // The copy here goes even if Mailmunch can't be reached; then say it may still work elsewhere.
  const ended = await revokeLogin(l).then(() => true, () => false);
  forgetLogin();
  saveSettings({});
  for (const p of allPlans()) takePlan(p.id);
  return { status: 'done', message: ended ? 'Logged out. This login no longer works anywhere.' : "Logged out on this computer, but Mailmunch couldn't be reached to end the login there. It ends by itself within 30 days, or in Mailmunch under Connected apps." };
}

async function whoami(): Promise<Result> {
  const w = await whoIsThis();
  let site = settings().site;
  if (!site && w.siteIds.length === 1) site = await chosenSite();
  const store = process.env.MAILMUNCH_ACCESS_TOKEN ? 'MAILMUNCH_ACCESS_TOKEN' : storeKind() === 'keychain' ? 'system keychain' : 'a file only you can read (no system keychain here)';
  return {
    status: 'done',
    message: `Logged in as ${w.email ?? 'an account without an email address'}.`,
    data: {
      email: w.email,
      emailConfirmed: w.emailConfirmed,
      ...(w.emailConfirmed ? {} : { confirmEmailAt: `${w.dashboard}/verify-email` }),
      access: w.access, accessMeans: ACCESS_NAME[w.access], sites: w.siteIds.length, loginKeptIn: store,
      ...(process.env.MAILMUNCH_URL ? { server: serverUrl() } : {}),
    },
    ...(site ? { site } : {}),
    next: [
      ...(w.emailConfirmed ? [] : [`The person opens ${w.dashboard}/verify-email and confirms their email. Until then nothing can be sent or published.`]),
      ...(site ? [] : w.siteIds.length ? ['mailmunch sites list', 'mailmunch sites use SITE-ID'] : ['mailmunch sites create YOUR-DOMAIN.COM']),
    ],
  };
}

// ------------------------------------------------------- one-tool commands
// Notes meant for a chat app that draws previews, or already carried by the CLI's own plan.
const HIDE = new Set(['confirmationId', 'needsConfirmation', 'confirmationExpiresAt', 'previewNote', 'expectTexts', 'next']);
const NOTE = /note|help|hint|connectMore|blockers|unavailable/i;
function tidy(value: any, key = ''): any {
  // A form's Submit button and the address itself are not fields anyone can fill in.
  if (Array.isArray(value)) return value.filter((v) => !/^CustomField::(Submit|EmailField)$/.test(v?.type)).map((v) => tidy(v, key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).filter(([k, v]) => !HIDE.has(k) && !(k === 'sendSchedule' && v === 'now') && !(k === 'textChanged' && String(v) === 'designed from scratch') && !(typeof v === 'string' && /^Most chat apps|^Mailmunch has built/.test(v))).map(([k, v]) => [k, tidy(v, k)]));
  if (typeof value !== 'string') return value;
  if (key === 'type') return ({ Popover: 'popup', Embedded: 'embedded', Topbar: 'topbar', Scrollbox: 'slidein' } as Record<string, string>)[value] ?? value.replace(/^(CustomField|Email)::/, '').replace(/(.)Field$/, '$1');
  return NOTE.test(key) ? inCliWords(value) : value;
}

const planResult = (summary: string, details: unknown, planId: string, expiresAt: number, site?: Result['site']): Result => ({
  status: 'needs_confirmation',
  message: `NOTHING HAS HAPPENED YET. ${summary}`,
  data: { planId, expiresAt: new Date(expiresAt).toISOString(), ...(details ? { details } : {}) },
  ...(site ? { site } : {}),
  next: [`mailmunch confirm ${planId}     (only after the account owner has seen this plan and said yes; lasts 10 minutes)`],
});

async function call(tool: string, args: Record<string, unknown>, writes: boolean, again = false): Promise<ToolReply> {
  try {
    return await callTool(tool, args, writes);
  } catch (e) {
    // A contact added a moment ago can take a second or two to become readable.
    if (tool === 'get_contact' && !again && e instanceof CliError && e.code === 'not_found') {
      await sleep(2500);
      return call(tool, args, writes, true);
    }
    if (e instanceof CliError) throw new CliError(e.exit, e.code, inCliWords(e.message), e.next, e.data);
    throw e;
  }
}

async function runCommand(c: Command, argv: string[]): Promise<Result> {
  const { input, site: flag } = toolInput(c, argv);
  const site = c.site ? await chosenSite(flag) : undefined;
  const args: Record<string, any> = { ...(site ? { siteId: site.id } : {}), ...input };
  if (c.localPlan) {
    // Asking now also shows a dead login here, not after the owner's yes.
    const senders = (await call('list_senders', { siteId: site!.id }, false)).data.senders ?? [];
    const known = new Set<string>(senders.filter((x: any) => x.verified).map((x: any) => String(x.email).toLowerCase()));
    const strangers = c.tool === 'send_test_email' ? args.to.filter((x: string) => !known.has(x.toLowerCase())) : [];
    if (strangers.length) {
      // Mailmunch would refuse these, or quietly leave them out if another address is fine.
      throw new CliError(EXIT.failed, 'not_a_verified_sender', `Tests go only to this site's verified sender addresses, and ${strangers.join(', ')} is not one. Being the login's email address is not enough. Nothing was sent.`, [
        known.size ? `Use one of these: ${[...known].join(', ')}` : 'mailmunch senders add ADDRESS     (this site has no verified sender yet; the link it emails must be clicked)',
      ]);
    }
    const summary = c.localPlan(args);
    const p = savePlan({ tool: c.tool, args, summary, site, login: loadLogin()?.clientId ?? null });
    return planResult(p.summary, null, p.id, p.expiresAt, site);
  }
  const r = await call(c.tool, args, c.access !== 'read');
  if (r.data.blockers?.length) throw new CliError(EXIT.failed, 'blocked', inCliWords(r.message), c.tool === 'send_broadcast' ? ['mailmunch senders list     (a verified sender is needed to send)'] : [], tidy(r.data));
  if (r.data.confirmationId) {
    const summary = inCliWords(r.message.split(' Nothing has happened yet:')[0]).replace('(Popover)', '(popup)');
    const p = savePlan({ tool: c.tool, args: { ...args, confirmationId: r.data.confirmationId }, summary, site, login: loadLogin()?.clientId ?? null });
    return planResult(summary, tidy(r.data), p.id, p.expiresAt, site);
  }
  // Mailmunch leaves out lists it doesn't know without saying so; the person must not find out later.
  const kept = Array.isArray(r.data.listIds) ? r.data.listIds.map(Number) : null;
  const lost = kept && Array.isArray(input.listIds) ? input.listIds.filter((l: number) => !kept.includes(l)) : [];
  const warning = lost.length ? ` WARNING: ${lost.map((l: number) => `list #${l}`).join(', ')} isn't on this site, so it was left out (see: mailmunch lists list).` : '';
  const data = tidy(r.data);
  const message = c.tool === 'list_custom_fields' ? `${data.fields?.length ?? 0} field(s).` : inCliWords(r.message) + warning;
  return { status: 'done', message, data, ...(site ? { site } : {}), next: c.next?.(r.data) ?? [] };
}

async function confirm(argv: string[]): Promise<Result> {
  const { positionals } = parse(argv, {}, 'mailmunch confirm');
  if (positionals.length > 1) throw wrong('Confirm one plan at a time.', 'mailmunch confirm');
  if (!positionals.length) {
    const waiting = allPlans().map((p) => ({ planId: p.id, plan: p.summary, expiresAt: new Date(p.expiresAt).toISOString() }));
    return { status: 'done', message: waiting.length ? `${waiting.length} plan(s) waiting. Nothing was carried out.` : 'No plans are waiting.', data: { plans: waiting }, next: waiting.length ? ['mailmunch confirm PLAN-ID'] : [] };
  }
  const p = takePlan(positionals[0]);
  if (!p) throw new CliError(EXIT.failed, 'no_such_plan', `No plan "${positionals[0]}" is waiting. Plans last 10 minutes and work once. Nothing was done.`, ['Run the original command again for a new plan.', 'mailmunch confirm     (shows the plans that are waiting)']);
  if (p.login !== (loadLogin()?.clientId ?? null)) throw new CliError(EXIT.failed, 'different_login', 'That plan was made with a different login. Nothing was done.', ['Run the original command again for a new plan.']);
  const r = await call(p.tool, p.args, true);
  return { status: 'done', message: inCliWords(r.message), data: tidy(r.data), ...(p.site ? { site: p.site } : {}) };
}

// ------------------------------------------------------------------- main
async function main(argv: string[], json: boolean): Promise<Result | string> {
  const helpAsked = argv.some((a) => a === '--help' || a === '-h') || argv[0] === 'help';
  // Only the leading words name the command; "help" can come before them.
  const words = argv.filter((a) => a !== '--help' && a !== '-h');
  if (words[0] === 'help') words.shift();
  // "mailmunch --site 5 lists list" reads naturally too.
  while (/^--site(=|$)/.test(words[0] ?? '')) words.push(...words.splice(0, words[0].includes('=') ? 1 : 2));
  const [group, action, ...rest] = words;
  if (group === '--version' || group === '-v' || group === 'version') return json ? { status: 'done', message: VERSION, data: { version: VERSION } } : `${VERSION}\n`;
  const asData = (g?: string, a?: string): Result => ({ status: 'done', message: 'Help.', data: helpData({ group: g, action: a }) });
  if (!group) return json ? asData() : mainHelp();

  const special = SPECIAL.find((s) => s.name === group || s.name === `${group} ${action}`);
  const isGroup = GROUPS.some((g) => g[0] === group);
  if (!special && !isGroup) {
    const close = nearest(group, [...GROUPS.map((g) => g[0]), ...SPECIAL.map((s) => s.name.split(' ')[0])]);
    throw wrong(`There is no command "${group}".${close ? ` Did you mean "${close}"?` : ''}`, 'mailmunch', 'unknown_command');
  }
  if (special) {
    if (helpAsked) return json ? asData(...(special.name.split(' ') as [string, string?])) : specialHelp(special);
    const own = words.slice(special.name.split(' ').length);
    switch (special.name) {
      case 'signup': return login(own, 'signup', json);
      case 'login': return login(own, 'login', json);
      case 'confirm': return confirm(own);
      case 'sites use': return sitesUse(parse(own, {}, 'mailmunch sites use').positionals[0]);
      default: {
        const extra = parse(own, {}, `mailmunch ${special.name}`).positionals[0];
        if (extra) throw wrong(`Didn't expect "${extra}".`, `mailmunch ${special.name}`);
        return special.name === 'logout' ? logout() : special.name === 'whoami' ? whoami() : sitesList();
      }
    }
  }
  if (!action || (helpAsked && action.startsWith('-'))) return json ? asData(group) : groupHelp(group);
  const command = findCommand(group, action);
  if (!command) {
    const names = [...COMMANDS.filter((c) => c.path[0] === group).map((c) => c.path[1]), ...(group === 'sites' ? ['list', 'use'] : [])];
    const close = nearest(action, names);
    throw wrong(`"mailmunch ${group}" has no "${action}".${close ? ` Did you mean "${close}"?` : ''} It has: ${names.join(', ')}.`, `mailmunch ${group}`, 'unknown_command');
  }
  if (helpAsked) return json ? asData(group, action) : commandHelp(command);
  return runCommand(command, rest);
}

const argv = process.argv.slice(2);
const json = argv.includes('--json');
// `| head` closing the pipe early is not an error worth a stack trace.
process.stdout.on('error', (e: any) => process.exit(e?.code === 'EPIPE' ? 0 : 1));
try {
  const r = await main(argv.filter((a) => a !== '--json'), json);
  if (typeof r === 'string') process.stdout.write(r);
  else {
    printResult(r, json);
    process.exitCode = exitFor(r);
  }
} catch (e) {
  process.exitCode = printError(e, json);
}
