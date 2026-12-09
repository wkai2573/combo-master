import pkg from '../../package.json';
import { cardTable, readTableCards, readTableCharacters, type UidPrefix } from '../../src/data/cardTableData';
import { blankMoveAdditions, cardValue, emptyDraft, makeDiff, orderLists, orderOf, type Draft, type Edit, type OrderList } from '../../src/data/cardTableDraft';
import { additionRecord, allocateNumbers, baselineKey, draftFrom, editorPath, mergeDraft,
  rebaseDraft, remapNumbers, same, temporaryNumber, type Choice, type DraftConflict } from '../../src/data/cardTableSync';
import type { D1Like } from './d1';

/** login 是小寫的 GitHub 帳號名；canEdit 表示對倉庫有 push 以上權限 */
export type EditorIdentity = { login: string; canEdit: boolean; maintainer: boolean };
type Row = { revision: number; baseline: string; version: string; draft: string; review: string; seq: string; authors: string };
type SavedOperation = { numbers: string };
const maxDraftBytes = 280_000;
const maxBodyBytes = 650_000;
const issuedPrefixes = Object.keys(cardTable.uidSeq) as UidPrefix[];
const cards = readTableCards(cardTable);
const characters = readTableCharacters(cardTable);
const recordsByPrefix = {
  A: new Map(cards.map((item) => [item.id, item])),
  E: new Map(cards.map((item) => [item.id, item])),
  B: new Map(cards.map((item) => [item.id, item])),
  X: new Map(cards.map((item) => [item.id, item])),
  C: new Map(characters.map((item) => [item.id, item])),
  K: new Map(cardTable.keywords.map((item) => [item.name, item])),
};

function officialValue(edit: Edit) {
  if (Object.hasOwn(orderLists, edit.uid)) return orderOf(cardTable, edit.uid as OrderList);
  const record = recordsByPrefix[edit.uid[0] as UidPrefix]?.get(cardTable.uids[edit.uid]);
  return record && cardValue(record, edit.field);
}

function normalize(draft: Draft): Draft {
  const keys = new Set<string>();
  for (const addition of draft.additions) {
    const { type, id } = additionRecord(addition);
    const key = type + ':' + id;
    if (keys.has(key)) throw new Error('新增項目的名稱已有人使用，請換一個名稱。');
    if (recordsByPrefix[addition.uid[0] as UidPrefix].has(id)) throw new Error('正式卡表已有同名項目。');
    keys.add(key);
  }
  for (const deletion of draft.deletions)
    if (cardTable.uids[deletion.uid] !== deletion.id) throw new Error('待刪除項目已更新，請重新確認。');
  for (const edit of draft.edits)
    if (!same(officialValue(edit), edit.base)) throw new Error('草稿欄位的正式值已更新，請重新確認。');
  return draftFrom(draft);
}

function out(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
}

const decodeDraft = (value: string): Draft => JSON.parse(value);

/** 每張卡（角色、關鍵字）在草稿裡的內容，用來判斷這次儲存動到了哪些項目 */
function recordParts(draft: Draft) {
  const parts = new Map<string, string[]>();
  const part = (uid: string) => parts.get(uid) ?? parts.set(uid, []).get(uid)!;
  for (const edit of draft.edits) part(edit.uid).push(JSON.stringify(edit));
  for (const addition of draft.additions) part(addition.uid).push(JSON.stringify(addition));
  for (const deletion of draft.deletions) part(deletion.uid).push(JSON.stringify(deletion));
  for (const list of parts.values()) list.sort();
  return parts;
}

/** 依這次儲存更新「誰最後動過這個項目」：內容有變的項目記為目前操作者，其餘沿用，不在草稿裡的項目移除 */
function nextAuthors(previous: Record<string, string>, before: Draft, after: Draft, login: string) {
  const old = recordParts(before);
  const authors: Record<string, string> = {};
  for (const [uid, parts] of recordParts(after)) {
    const changed = JSON.stringify(old.get(uid)) !== JSON.stringify(parts);
    if (changed) authors[uid] = login;
    else if (previous[uid]) authors[uid] = previous[uid];
  }
  return authors;
}
const decodeReview = (value: string): DraftConflict[] => JSON.parse(value);

function view(row: Row, identity: EditorIdentity) {
  return { revision: row.revision, baseline: row.baseline, draft: decodeDraft(row.draft),
    review: decodeReview(row.review), authors: JSON.parse(row.authors) as Record<string, string>,
    actor: identity.login, maintainer: identity.maintainer };
}

async function readBody(request: Request) {
  if (!request.body) throw new Error('請提供草稿。');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > maxBodyBytes) {
      await reader.cancel();
      throw new Error('草稿超出同步容量。');
    }
    text += decoder.decode(value, { stream: true });
  }
  const input: unknown = JSON.parse(text + decoder.decode());
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('請提供有效的草稿內容。');
  return input as Record<string, unknown>;
}

function precedes(a: string, b: string) {
  const [left, right] = [a, b].map((version) => version.split('.').map(Number));
  return (left[0] - right[0] || left[1] - right[1] || left[2] - right[2]) < 0;
}

export async function handleCardEditor(request: Request, db: D1Like, identity?: EditorIdentity, devOrigin?: string): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.slice(editorPath.length);
  // 任何人都能查自己的登入狀態，頁面靠它決定要顯示唯讀還是可編輯。不含任何草稿內容
  if (path === '/me' && request.method === 'GET') return out({ login: identity?.login ?? null, canEdit: !!identity?.canEdit, maintainer: !!identity?.maintainer });
  if (!identity) return out({ error: '請先登入卡表共編。' }, 403);
  if (!identity.canEdit) return out({ error: '你不是這個倉庫的共同編輯者，無法編輯卡表。' }, 403);
  const origin = request.headers.get('origin');
  const sameOrigin = origin === url.origin || (origin === devOrigin && ['localhost', '127.0.0.1'].includes(url.hostname));
  if (request.method !== 'GET' && (request.method !== 'POST' || !sameOrigin
    || request.headers.get('content-type')?.split(';')[0] !== 'application/json')) return out({ error: '請從卡表頁送出操作。' }, 403);
  if (!(request.method === 'GET' ? ['/draft'].includes(path)
    : ['/draft', '/clear', '/export', '/review'].includes(path))) return out({ error: '找不到操作。' }, 404);
  if (path === '/clear' && !identity.maintainer) return out({ error: '需要維護者權限。' }, 403);

  const baseline = await baselineKey();
  const now = Date.now();
  const initialDraft = JSON.stringify(emptyDraft());
  const read = () => db.prepare('SELECT revision, baseline, version, draft, review, seq, authors FROM card_editor WHERE id = 1').first<Row>();
  if (!await read()) await db.prepare('INSERT OR IGNORE INTO card_editor (id, revision, baseline, version, draft, review, seq, actor, changed_at, operation, numbers) VALUES (1, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(baseline, pkg.version, initialDraft, '[]', JSON.stringify(cardTable.uidSeq), '', now, '', '{}').run();

  const write = async (previous: Row, next: Row, actor: string, id: string, numbers: Record<string, string>) => {
    if (new TextEncoder().encode(next.draft + next.review).byteLength > maxDraftBytes) throw new Error('草稿超出同步容量。');
    const result = await db.prepare('UPDATE card_editor SET revision = revision + 1, baseline = ?, version = ?, draft = ?, review = ?, seq = ?, authors = ?, actor = ?, changed_at = ?, operation = ?, numbers = ? WHERE id = 1 AND revision = ?')
      .bind(next.baseline, next.version, next.draft, next.review, next.seq, next.authors, actor, now, id, JSON.stringify(numbers), previous.revision).run();
    // 操作紀錄由資料庫觸發器 card_editor_operations_record 在同一筆更新內寫入，避免兩步之間中斷而失去去重資料
    return result.meta.changes > 0;
  };
  let body: Record<string, unknown> = {};
  if (request.method === 'POST') {
    try { body = await readBody(request); } catch (error) { return out({ error: String(error) }, 400); }
    if (body.actor !== identity.login) return out({ error: '登入帳號已變更，請重新載入頁面。', versionChanged: true }, 409);
    if (body.baseline !== baseline) return out({ error: '卡表已更新，請重新載入頁面。', versionChanged: true }, 409);
  }
  for (let retry = 0; retry < 5; retry++) {
    const row = (await read())!;
    const cloud = decodeDraft(row.draft);
    const review = decodeReview(row.review);
    const seq: typeof cardTable.uidSeq = JSON.parse(row.seq);
    if (row.baseline !== baseline) {
      if (!precedes(row.version, pkg.version)) return out({ error: '卡表版本正在切換，請稍後重新載入。', versionChanged: true }, 409);
      const receipt = cardTable.cloudPublication;
      const exported = receipt ? await db.prepare('SELECT draft, revision FROM card_editor_exports WHERE receipt = ?').bind(receipt).first<{ draft: string; revision: number }>() : null;
      const published = exported && exported.revision <= row.revision ? decodeDraft(exported.draft) : emptyDraft();
      const next = rebaseDraft(cloud, published, cardTable);
      const nextSeq = { ...seq };
      for (const prefix of issuedPrefixes) nextSeq[prefix] = Math.max(seq[prefix], cardTable.uidSeq[prefix]);
      const renamed: Record<string, string> = {};
      const additions = next.draft.additions.map((item) => {
        if (!Object.hasOwn(cardTable.uids, item.uid)) return item;
        const prefix = item.uid[0] as UidPrefix;
        return { ...item, uid: renamed[item.uid] = prefix + ++nextSeq[prefix] };
      });
      const kept = recordParts({ ...next.draft, additions });
      const previousAuthors: Record<string, string> = JSON.parse(row.authors);
      const authors = Object.fromEntries([...kept.keys()].flatMap((uid) => {
        const author = previousAuthors[Object.keys(renamed).find((old) => renamed[old] === uid) ?? uid];
        return author ? [[uid, author]] : [];
      }));
      const nextRow = { ...row, baseline, version: pkg.version, draft: JSON.stringify({ ...next.draft, additions }),
        review: JSON.stringify([...new Map([...review, ...next.review].map((entry) => [entry.key, entry])).values()]),
        seq: JSON.stringify(nextSeq), authors: JSON.stringify(authors) };
      if (await write(row, nextRow, '正式卡表', crypto.randomUUID(), {})) {
        if (receipt) await db.prepare('DELETE FROM card_editor_exports WHERE receipt = ?').bind(receipt).run();
      }
      continue;
    }
    const state = view(row, identity);
    if (request.method === 'GET') {
      return out(state);
    }
    if (path === '/export') {
      if (body.revision !== row.revision) return out({ state, error: '有新的草稿改動，請同步後重試。' }, 409);
      const diff = makeDiff(cardTable, cloud, pkg.version);
      if (blankMoveAdditions(diff.additions).length) return out({ error: '請替新增招式補上特徵或效果文字。' }, 400);
      const receipt = baseline + '-' + row.revision;
      await db.prepare('INSERT OR IGNORE INTO card_editor_exports VALUES (?, ?, ?)')
        .bind(receipt, JSON.stringify(diff), row.revision).run();
      return out({ ...diff, cloudRevision: receipt });
    }
    const id = body.operation;
    if (typeof id !== 'string' || !/^[\da-f-]{36}$/i.test(id)) return out({ error: '同步操作編號格式錯誤。' }, 400);
    const duplicate = await db.prepare('SELECT numbers FROM card_editor_operations WHERE actor = ? AND operation = ?').bind(identity.login, id).first<SavedOperation>();
    if (duplicate) return out({ state, applied: cloud, mapping: JSON.parse(duplicate.numbers) });
    try {
      let candidate = cloud;
      let nextReview = review;
      const reissued: Record<string, string> = {};
      if (path === '/draft') {
        const before = draftFrom(body.before);
        const desired = draftFrom(body.draft);
        const allowed = new Set(cloud.additions.map(({ uid }) => uid));
        if (desired.additions.some(({ uid }) => Number(uid.slice(1)) < temporaryNumber && !allowed.has(uid))
          || before.additions.some(({ uid }) => !cloud.additions.some((entry) => entry.uid === uid)
            && Number(uid.slice(1)) >= temporaryNumber)) throw new Error('新增項目須由雲端發號。');
        for (const entry of desired.additions) {
          if (Number(entry.uid.slice(1)) < temporaryNumber) continue;
          const record = additionRecord(entry);
          const existing = cloud.additions.find((item) => {
            const other = additionRecord(item);
            return record.type === other.type && record.id === other.id;
          });
          if (existing) reissued[entry.uid] = existing.uid;
        }
        const merged = mergeDraft(remapNumbers(before, reissued), remapNumbers(desired, reissued), cloud);
        if (merged.conflicts.length) return out({ state, conflicts: merged.conflicts, mapping: reissued }, 409);
        candidate = merged.draft;
      } else {
        if (body.revision !== row.revision) return out({ state, error: '草稿已更新，請確認新版後再操作。' }, 409);
        if (path === '/clear') {
          candidate = emptyDraft();
          nextReview = [];
        } else if (path === '/review') {
          const entry = review.find(({ key }) => key === body.key);
          if (!entry) return out({ error: '找不到待確認的變更。' }, 404);
          if (body.choice === 'mine' && entry.mine && typeof entry.mine === 'object' && 'field' in entry.mine) {
            const edit = entry.mine as Edit;
            if (!same(officialValue(edit), edit.base) || cloud.deletions.some(({ uid }) => uid === edit.uid)
              || cloud.edits.some(({ uid, field }) => uid === edit.uid && field === edit.field))
              return out({ error: '這個欄位已有其他改動，請先在卡表上確認。' }, 409);
            candidate = { ...cloud, edits: [...cloud.edits, edit] };
          } else if (body.choice !== 'cloud') return out({ error: '請在卡表重新編輯這筆變更，或標示已處理。' }, 400);
          nextReview = review.filter(({ key }) => key !== entry.key);
        }
      }
      const { draft, mapping, seq: nextSeq } = allocateNumbers(normalize(candidate), seq);
      Object.assign(mapping, reissued);
      const authors = nextAuthors(JSON.parse(row.authors), cloud, draft, identity.login);
      const next = { ...row, draft: JSON.stringify(draft), review: JSON.stringify(nextReview), seq: JSON.stringify(nextSeq), authors: JSON.stringify(authors) };
      if (await write(row, next, identity.login, id, mapping))
        return out({ state: view({ ...next, revision: row.revision + 1 }, identity), applied: draft, mapping });
    } catch (error) {
      return out({ error: error instanceof Error ? error.message : '草稿無法儲存。' }, 400);
    }
  }
  return out({ error: '目前有其他人同時儲存，請稍後重試。' }, 503);
}
