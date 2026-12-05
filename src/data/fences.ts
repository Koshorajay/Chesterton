import { kvs, WhereConditions } from '@forge/kvs';
import { createHash, randomUUID } from 'node:crypto';
import type { FenceRecord, PersonRef } from '../engine/types';

/*
 * Recorded rationale ("fence records"): what a person confirmed about why
 * something exists. Stored in Forge storage, so it never leaves Atlassian.
 *
 * Layout:
 *   fence:id:<id>                 → FenceRecord
 *   fence:key:<ISSUE-KEY>:<id>    → id
 *   fence:path:<hash>:<id>        → id
 *   fence:sym:<hash>:<id>         → id
 */

const ID = 'fence:id:';
const MAX_INDEX_LOOKUPS = 20;

const digest = (value: string) => createHash('sha256').update(value).digest('hex').slice(0, 24);

export function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase();
}

const keyPrefix = (issueKey: string) => `fence:key:${issueKey.toUpperCase()}:`;
const pathPrefix = (path: string) => `fence:path:${digest(normalizePath(path))}:`;
const symbolPrefix = (symbol: string) => `fence:sym:${digest(symbol.trim().toLowerCase())}:`;

function indexKeys(record: FenceRecord): string[] {
  return [
    ...record.issueKeys.map((k) => keyPrefix(k) + record.id),
    ...(record.filePath ? [pathPrefix(record.filePath) + record.id] : []),
    ...(record.symbol ? [symbolPrefix(record.symbol) + record.id] : []),
  ];
}

export async function saveRecord(input: Omit<FenceRecord, 'id' | 'recordedAt'>, now = new Date()): Promise<FenceRecord> {
  // Only the account ID is stored. Names are looked up from Jira when a record is shown,
  // so Chesterton keeps no copy of anyone's name.
  const recordedBy = input.recordedBy ? { accountId: input.recordedBy.accountId, displayName: '' } : undefined;
  const record: FenceRecord = { ...input, ...(recordedBy ? { recordedBy } : {}), id: randomUUID(), recordedAt: now.toISOString() };
  await kvs.set(ID + record.id, record);
  await Promise.all(indexKeys(record).map((k) => kvs.set(k, record.id)));
  return input.recordedBy ? { ...record, recordedBy: input.recordedBy } : record;
}

/** Fills in recorders' current names, looked up by account ID. Unknown accounts become "A teammate". */
export async function nameRecords(
  records: FenceRecord[],
  lookup: (accountId: string) => Promise<PersonRef | null>,
): Promise<FenceRecord[]> {
  const ids = [...new Set(records.map((r) => r.recordedBy?.accountId).filter((id): id is string => Boolean(id)))];
  const people = new Map(await Promise.all(ids.map(async (id) => [id, await lookup(id).catch(() => null)] as const)));
  return records.map((r) => {
    if (!r.recordedBy?.accountId) return r;
    const person = people.get(r.recordedBy.accountId);
    return { ...r, recordedBy: person ?? { accountId: r.recordedBy.accountId, displayName: 'A teammate' } };
  });
}

export async function findRecords(query: { issueKeys: string[]; filePaths: string[]; symbols: string[] }): Promise<FenceRecord[]> {
  const prefixes = [
    ...query.filePaths.map(pathPrefix),
    ...query.symbols.map(symbolPrefix),
    ...query.issueKeys.map(keyPrefix),
  ].slice(0, MAX_INDEX_LOOKUPS);
  const ids = new Set<string>();
  await Promise.all(
    prefixes.map(async (prefix) => {
      const page = await kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(20).getMany<string>();
      for (const r of page.results) if (typeof r.value === 'string') ids.add(r.value);
    }),
  );
  const records = await Promise.all([...ids].map((id) => kvs.get<FenceRecord>(ID + id)));
  return records.filter((r): r is FenceRecord => Boolean(r));
}

export async function listRecords(limit = 50): Promise<FenceRecord[]> {
  const page = await kvs.query().where('key', WhereConditions.beginsWith(ID)).limit(limit).getMany<FenceRecord>();
  return page.results.map((r) => r.value).sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
}

export async function deleteRecord(id: string): Promise<boolean> {
  const record = await kvs.get<FenceRecord>(ID + id);
  if (!record) return false;
  await Promise.all([...indexKeys(record).map((k) => kvs.delete(k)), kvs.delete(ID + id)]);
  return true;
}
