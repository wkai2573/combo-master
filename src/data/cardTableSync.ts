import { cardTable, readTableCards, readTableCharacters, type CardTableData, type UidPrefix } from './cardTableData';
import { addedCharacterFields, cardFields, cardValue, emptyDraft, exFields, keywordFields, orderOf, orderLists,
  parseDiff, previewCard, realignDraft, type Addition, type Draft, type Edit, type OrderList } from './cardTableDraft';
import { isExCardId } from './exCards';

export const editorPath = '/combo-master/cardTable/editor';
export const temporaryNumber = 1_000_000_000_000;
export type Choice = 'cloud' | 'mine';
export type DraftConflict = { key: string; base: unknown; cloud: unknown; mine: unknown };
export type DraftState = { revision: number; baseline: string; draft: Draft; review: DraftConflict[] };
export type EditorState = DraftState & { actor: string; maintainer: boolean };
export type HistoryEntry = { revision: number; actor: string; time: number; changes: DraftConflict[] };

export const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (a == null || b == null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) || Array.isArray(b))
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => same(item, b[i]));
  const left = Object.entries(a);
  return left.length === Object.keys(b).length && left.every(([key, value]) => Object.hasOwn(b, key) && same(value, (b as Record<string, unknown>)[key]));
};

export function draftFrom(input: unknown): Draft {
  if (!input || typeof input !== 'object') throw new Error('草稿格式錯誤');
  const { edits, additions, deletions } = input as Draft;
  const parsed = parseDiff({ formatVersion: 1, baseVersion: 'sync', edits, additions, deletions });
  return { edits: parsed.edits, additions: parsed.additions, deletions: parsed.deletions };
}

let fingerprint: Promise<string> | undefined;
export const baselineKey = () => fingerprint ??= crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(JSON.stringify([cardTable, readTableCards(cardTable), readTableCharacters(cardTable)])))
  .then((buffer) => Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join(''));

function groups(draft: Draft) {
  type Row = { edits: Map<string, Edit>; deletion?: Draft['deletions'][number]; addition?: Addition };
  const rows = new Map<string, Row>();
  const row = (id: string) => {
    const existing = rows.get(id);
    if (existing) return existing;
    const next: Row = { edits: new Map() };
    rows.set(id, next);
    return next;
  };
  for (const edit of draft.edits) row(edit.uid).edits.set(edit.field, edit);
  for (const deletion of draft.deletions) row(deletion.uid).deletion = deletion;
  for (const addition of draft.additions) row(addition.uid).addition = addition;
  return rows;
}

export function additionRecord(addition: Addition) {
  if ('card' in addition) return { type: 'card' as const, id: addition.card.id, value: addition.card };
  if ('character' in addition) return { type: 'character' as const, id: addition.character.id, value: addition.character };
  return { type: 'keyword' as const, id: addition.keyword.name, value: addition.keyword };
}

export function mergeDraft(base: Draft, mine: Draft, cloud: Draft, choices: Record<string, Choice> = {}) {
  const [before, proposed, saved] = [base, mine, cloud].map(groups);
  const draft = emptyDraft();
  const conflicts: DraftConflict[] = [];
  const changes: DraftConflict[] = [];
  function pick<T>(key: string, base: T, mine: T, cloud: T): T {
    if (same(mine, base)) return cloud;
    changes.push({ key, base, mine, cloud });
    if (same(cloud, base) || same(mine, cloud)) return mine;
    const choice = Object.hasOwn(choices, key) ? choices[key] : undefined;
    if (!choice) conflicts.push({ key, base, mine, cloud });
    return choice === 'mine' ? mine : cloud;
  }
  for (const uid of new Set([...saved.keys(), ...proposed.keys(), ...before.keys()])) {
    const b = before.get(uid);
    const m = proposed.get(uid);
    const c = saved.get(uid);
    const edits = (row: typeof b) => Object.fromEntries(row?.edits ?? []);
    const deleted = [b, m, c].some((row) => row?.deletion);
    if (deleted) {
      const body = (row: typeof b) => ({ edits: edits(row), ...(row?.deletion && { deletion: row.deletion }) });
      const selected = pick(uid, body(b), body(m), body(c));
      if (selected.deletion) draft.deletions.push(selected.deletion);
      else draft.edits.push(...Object.values(selected.edits));
    } else {
      for (const field of new Set([...(b?.edits.keys() ?? []), ...(m?.edits.keys() ?? []), ...(c?.edits.keys() ?? [])])) {
        const edit = pick(uid + ':' + field, b?.edits.get(field), m?.edits.get(field), c?.edits.get(field));
        if (edit) draft.edits.push(edit);
      }
    }
    const additions = [b?.addition, m?.addition, c?.addition] as const;
    const [old, local, remote] = additions;
    if (old && local && remote) {
      const [start, next, current] = additions.map((entry) => additionRecord(entry!).value as unknown as Record<string, unknown>);
      const merged = Object.fromEntries([...new Set([...Object.keys(start), ...Object.keys(next), ...Object.keys(current)])]
        .map((field) => [field, pick(uid + ':' + field, start[field], next[field], current[field])])
        .filter(([, value]) => value !== undefined));
      draft.additions.push({ uid, [additionRecord(old).type]: merged } as Addition);
    } else {
      const entry = pick(uid + ':新增', old, local, remote);
      if (entry) draft.additions.push(entry);
    }
  }
  return { draft, conflicts, changes };
}

export function draftChanges(before: Draft, after: Draft): DraftConflict[] {
  return mergeDraft(before, after, before).changes;
}

export function remapNumbers(draft: Draft, mapping: Record<string, string>): Draft {
  return { ...draft, additions: draft.additions.map((entry) => ({ ...entry, uid: mapping[entry.uid] ?? entry.uid })) };
}

export function allocateNumbers(draft: Draft, seq: CardTableData['uidSeq']) {
  const next = { ...seq };
  const mapping: Record<string, string> = {};
  for (const { uid } of draft.additions) {
    if (Number(uid.slice(1)) < temporaryNumber) continue;
    const prefix = uid[0] as UidPrefix;
    mapping[uid] = prefix + ++next[prefix];
  }
  return { draft: remapNumbers(draft, mapping), mapping, seq: next };
}

export function rebaseDraft(draft: Draft, published: Draft, table: CardTableData) {
  const review: DraftConflict[] = [];
  const next = emptyDraft();
  const cards = readTableCards(table);
  const chars = readTableCharacters(table);
  const records = new Map(Object.entries(table.uids).map(([uid, id]) => [uid,
    (uid.startsWith('C') ? chars.find((record) => record.id === id)
      : uid.startsWith('K') ? table.keywords.find((record) => record.name === id)
        : cards.find((record) => record.id === id))]));
  const mark = (key: string, base: unknown, cloud: unknown, mine: unknown) => review.push({ key, base, cloud, mine });
  const aligned = realignDraft(table, draft);
  const publishedAligned = realignDraft(table, published);
  const matching = (uid: string) => {
    const old = published.additions.find((entry) => entry.uid === uid);
    if (!old) return;
    const { id } = additionRecord(old);
    return [...records].find(([newUid, record]) => newUid[0] === uid[0] && record && ('id' in record ? record.id : record.name) === id);
  };
  const officialRecord = (addition: Addition) => {
    const { id } = additionRecord(addition);
    const prefix = addition.uid[0];
    return [...records].find(([uid, record]) => record
      && (uid[0] === prefix || ('AEB'.includes(prefix) && 'AEB'.includes(uid[0])))
      && ('id' in record ? record.id : record.name) === id)?.[1];
  };
  for (const edit of draft.edits) {
    const order = Object.hasOwn(orderLists, edit.uid);
    const record = records.get(edit.uid);
    const current = order ? orderOf(table, edit.uid as OrderList) : record && cardValue(record, edit.field);
    const snapshot = published.edits.find(({ uid, field }) => uid === edit.uid && field === edit.field);
    if (order && !aligned.draft.edits.includes(edit) && !aligned.invalidated.includes(edit)) continue;
    if (same(current, edit.value)) continue;
    const orderPublished = order && snapshot && !publishedAligned.invalidated.includes(snapshot)
      && !publishedAligned.draft.edits.includes(snapshot);
    if (current !== undefined && (same(current, edit.base) || (snapshot && same(current, snapshot.value)) || orderPublished))
      next.edits.push({ ...edit, base: current });
    else mark(edit.uid + ':' + edit.field, edit.base, current, current === undefined ? null : { ...edit, base: current });
  }
  for (const edit of published.edits) {
    if (draft.edits.some(({ uid, field }) => uid === edit.uid && field === edit.field) || draft.deletions.some(({ uid }) => uid === edit.uid)) continue;
    const order = Object.hasOwn(orderLists, edit.uid);
    const record = records.get(edit.uid);
    const current = order ? orderOf(table, edit.uid as OrderList) : record && cardValue(record, edit.field);
    if (current === undefined || same(current, edit.base)) continue;
    const want = { ...edit, base: current, value: edit.base };
    if (same(current, edit.value) || (order && !publishedAligned.draft.edits.includes(edit) && !publishedAligned.invalidated.includes(edit)))
      next.edits.push(want);
    else mark(edit.uid + ':' + edit.field, edit.value, current, want);
  }
  for (const addition of draft.additions) {
    const { type, id, value } = additionRecord(addition);
    const match = matching(addition.uid);
    const old = match && published.additions.find(({ uid }) => uid === addition.uid);
    if (!match || !old || !match[1]) {
      const current = officialRecord(addition);
      if (!current) next.additions.push(addition);
      else if (aligned.draft.additions.includes(addition) || (type === 'keyword' && !same(current, value)))
        mark(addition.uid + ':新增', null, current, addition);
      continue;
    }
    const [uid, record] = match;
    const before = additionRecord(old).value;
    const fields = type === 'keyword' ? keywordFields : type === 'character' ? addedCharacterFields
      : isExCardId(id) ? exFields : cardFields;
    const proposed = type === 'card' && !isExCardId(id) && 'card' in addition ? previewCard(addition.card, []) : value;
    for (const field of fields) {
      const base = cardValue(before, field);
      const current = cardValue(record!, field);
      const wanted = cardValue(proposed, field);
      if (same(cardValue(value, field), base) || same(current, wanted)) continue;
      const edit = { uid, field, base: current, value: wanted };
      if (same(current, base)) next.edits.push(edit);
      else mark(uid + ':' + field, base, current, edit);
    }
  }
  for (const { uid } of published.additions) {
    if (!draft.additions.some((item) => item.uid === uid)) {
      const match = matching(uid);
      if (match && match[1]) next.deletions.push({ uid: match[0], id: 'id' in match[1] ? match[1].id : match[1].name });
    }
  }
  for (const deletion of draft.deletions) {
    if (table.uids[deletion.uid] === deletion.id) next.deletions.push(deletion);
  }
  for (const deletion of published.deletions) {
    if (!records.has(deletion.uid) && !draft.deletions.some(({ uid }) => uid === deletion.uid))
      mark(deletion.uid + ':撤銷刪除', deletion.id, null, { name: deletion.id, action: '重新加入' });
  }
  return { draft: next, review };
}
