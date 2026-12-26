// "Show the plan, then confirm." The server makes the plan and refuses a confirmation whose details
// changed; this keeps the exact request on disk for ten minutes so confirming is one short command.
import { randomInt } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cannotSave, configDir, listFiles, readJson, removeFile, serverKey, writeJson } from './config.js';

export interface Plan {
  id: string;
  server: string;
  /** The login it was made with (local plans; the server checks its own). */
  login: string | null;
  tool: string;
  args: Record<string, unknown>;
  summary: string;
  site?: { id: number; name?: string };
  expiresAt: number;
}
const TTL = 10 * 60_000;
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const file = (id: string) => `plan-${id}.json`;

export function savePlan(p: Omit<Plan, 'id' | 'server' | 'expiresAt'>): Plan {
  allPlans(); // clears out expired ones
  const id = Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
  const plan = { ...p, id, server: serverKey(), expiresAt: Date.now() + TTL };
  writeJson(file(id), plan);
  return plan;
}

export function allPlans(): Plan[] {
  const out: Plan[] = [];
  for (const f of listFiles('claim-')) if ((readJson<{ expiresAt: number }>(f)?.expiresAt ?? Infinity) < Date.now()) removeFile(f);
  for (const f of listFiles('plan-')) {
    const p = readJson<Plan>(f);
    if (!p || p.expiresAt < Date.now()) removeFile(f);
    else if (p.server === serverKey()) out.push(p);
  }
  return out;
}

/**
 * Hands a plan over once. Whoever creates the claim file may carry it out. Deleting the plan file
 * can't decide that: on macOS two processes deleting one file at the same moment can both succeed.
 */
export function takePlan(id: string): Plan | null {
  if (!/^[a-z0-9]{6}$/.test(id)) return null;
  const p = allPlans().find((x) => x.id === id);
  if (!p) return null;
  try {
    writeFileSync(join(configDir(), `claim-${id}.json`), JSON.stringify({ expiresAt: p.expiresAt + TTL }), { flag: 'wx', mode: 0o600 });
  } catch (e: any) {
    if (e?.code === 'EEXIST') return null;
    throw cannotSave(e);
  }
  removeFile(file(id));
  return p;
}
