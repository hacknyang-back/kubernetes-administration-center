// KAC local state: data dir, access token, read-only/admin mode, audit log (JSONL, no secret values).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dirname, '../../..');
export const DATA = resolve(process.env.KAC_DATA_DIR || join(ROOT, 'data'));
mkdirSync(DATA, { recursive: true, mode: 0o700 });

const tokenFile = join(DATA, 'token');
if (!existsSync(tokenFile)) { writeFileSync(tokenFile, randomBytes(24).toString('hex'), { mode: 0o600 }); }
chmodSync(tokenFile, 0o600);
export const TOKEN = readFileSync(tokenFile, 'utf8').trim();

// Every start is read-only; admin mode must be switched on explicitly (master prompt §10).
let mode: 'read' | 'admin' = 'read';
export const getMode = () => mode;
export const setMode = (m: 'read' | 'admin') => { mode = m; };

export type AuditEntry = { at: string; action: string; target: string; dryRun?: boolean; result: 'ok' | 'error'; status?: number; message?: string; identity?: string | null; context?: string | null; warnings?: string[] };
const auditFile = join(DATA, 'audit.jsonl');
export function audit(e: Omit<AuditEntry, 'at'>) {
  appendFileSync(auditFile, JSON.stringify({ at: new Date().toISOString(), ...e }) + '\n', { mode: 0o600 });
}
export function readAudit(limit = 500): AuditEntry[] {
  if (!existsSync(auditFile)) return [];
  return readFileSync(auditFile, 'utf8').trim().split('\n').filter(Boolean).slice(-limit).map((l) => JSON.parse(l)).reverse();
}
