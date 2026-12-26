// Calls one tool on Mailmunch's MCP server. All the Mailmunch knowledge (rules, plan limits, drafts
// switched off, plan-then-confirm) lives there; this file only carries the question and the answer.
import { accessToken, http } from './auth.js';
import { serverUrl } from './config.js';
import { CliError, EXIT } from './output.js';

export interface ToolReply {
  message: string;
  data: Record<string, any>;
}

/** The server answers as an event stream; the reply is the event carrying our id. */
export function parseReply(contentType: string, text: string): any {
  if (!contentType.includes('text/event-stream')) return JSON.parse(text);
  for (const event of text.split(/\r?\n\r?\n/)) {
    const data = event.split(/\r?\n/).filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
    if (!data) continue;
    const j = JSON.parse(data);
    if (j.id === 1) return j;
  }
  throw new Error('no reply in the stream');
}

const unsure = (writes: boolean) => (writes ? ['It may still have gone through: list the items to check before running it again.'] : ['Run the same command again in a minute.']);

export async function callTool(name: string, args: Record<string, unknown>, writes: boolean): Promise<ToolReply> {
  const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  let token = await accessToken();
  let r!: Response;
  let text = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      // Building a form or page waits for Mailmunch to render it, so this is generous.
      r = await http(`${serverUrl()}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body }, 100_000);
      text = await r.text();
    } catch (e: any) {
      // A connection that never opened did nothing; anything later might have.
      const neverSent = /ENOTFOUND|ECONNREFUSED|EAI_AGAIN/.test(String(e?.message));
      throw new CliError(EXIT.retry, 'unreachable', e instanceof CliError ? e.message : `The connection to Mailmunch broke (${e?.message ?? e}).`, neverSent && e instanceof CliError ? e.next : unsure(writes));
    }
    if (r.status !== 401 || attempt === 2) break;
    token = await accessToken(token);
  }
  let j: any;
  try {
    j = parseReply(r.headers.get('content-type') ?? '', text);
  } catch {
    throw new CliError(EXIT.retry, 'unreachable', `Mailmunch's answer couldn't be read (HTTP ${r.status}).`, unsure(writes));
  }
  if (r.status === 401) throw new CliError(EXIT.login, 'login_ended', 'This login has ended or was disconnected in Mailmunch.', ['mailmunch login']);
  if (r.status === 429) throw new CliError(EXIT.retry, 'busy', j.error?.message ?? 'Too many requests.', ['Wait a minute, then run the same command again.']);
  if (r.status >= 500) throw new CliError(EXIT.retry, 'unreachable', j.error?.message ?? `HTTP ${r.status}`, unsure(writes));
  if (j.error) throw new CliError(EXIT.failed, 'refused', j.error.message ?? 'Mailmunch refused the request.');

  const texts: string[] = (j.result?.content ?? []).filter((c: any) => c.type === 'text').map((c: any) => String(c.text));
  // The connector's "refresh your tool list" note is for chat apps; the CLI has no list to refresh.
  const own = texts.filter((t) => !t.startsWith('Note for the user (say this once'));
  // Drops the data echoed after the sentence, and advice about chat-app picture galleries.
  const message = (own.at(-1) ?? '').split('\n\n{')[0].split('\n\nMost chat apps show')[0].trim();
  if (j.result?.isError) throw refusal(message);
  return { message, data: j.result?.structuredContent ?? {} };
}

export function refusal(message: string): CliError {
  if (/^Not allowed yet:|needs? publish permission|doesn't have publish permission|only has read permission/.test(message)) {
    const wants = /"Make drafts" permission/.test(message) ? 'draft' : 'publish';
    return new CliError(EXIT.access, 'more_access_needed', wants === 'draft' ? 'This login can only look, not change anything. Nothing was changed.' : "This login isn't allowed to send, publish or delete. Nothing was changed.", [
      `mailmunch login --access ${wants}     (a person approves it in the browser)`,
    ]);
  }
  if (/verify your email address first/i.test(message)) {
    return new CliError(EXIT.failed, 'email_not_confirmed', "The account's email address isn't confirmed yet, and Mailmunch needs that before anything is sent or published. Nothing was changed.", ['mailmunch whoami     (gives the page where the person confirms it)']);
  }
  const contact = /No such subscriber with id: (\d+)/.exec(message)?.[1];
  if (contact) return new CliError(EXIT.failed, 'not_found', `There is no contact #${contact} on this site.`, ['mailmunch contacts list --email PART-OF-ADDRESS']);
  if (/isn't one this connection can reach/.test(message)) {
    return new CliError(EXIT.failed, 'not_found', "This login can't reach that site or item: the id is wrong, or it is on a site that wasn't chosen when the login was approved.", ['mailmunch sites list', 'mailmunch login     (to choose other sites when approving)']);
  }
  if (/^Too many /.test(message)) return new CliError(EXIT.retry, 'busy', message, ['Wait a minute, then run the same command again.']);
  if (/Input validation error|Invalid arguments/i.test(message)) return new CliError(EXIT.usage, 'bad_value', tidyValidation(message));
  return new CliError(EXIT.failed, 'refused', message || 'Mailmunch refused, without saying why.');
}

/** Zod's list of problems, as one line each. */
function tidyValidation(message: string): string {
  try {
    const issues = JSON.parse(message.slice(message.indexOf('['), message.lastIndexOf(']') + 1)) as { path: (string | number)[]; message: string }[];
    return issues.map((i) => `${i.path[0] ?? 'input'}: ${i.message}`).join('\n');
  } catch {
    return message.replace(/^.*(Input validation error|Invalid arguments)[^:]*:\s*/is, '');
  }
}
