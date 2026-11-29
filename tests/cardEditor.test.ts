import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import worker from '../server/src/cardEditorWorker';
import { cardTable } from '../src/data/cardTableData';
import { applyDiff, emptyDraft, type Draft, type Edit } from '../src/data/cardTableDraft';
import { editorPath, rebaseDraft, temporaryNumber, type EditorState } from '../src/data/cardTableSync';
import { sqliteD1 } from './sqliteD1';

const origin = 'https://game.tempura.page';
const editor = 'editor@example.test';
const maintainer = 'maintainer@example.test';
let env: Parameters<typeof worker.fetch>[1];

beforeEach(() => {
  env = { DB: sqliteD1(['0003-card-editor.sql']), CARD_EDITOR_AUD: 'card-table', CARD_EDITOR_MAINTAINERS: maintainer };
});

const access = (email: string, aud = 'card-table') => ({ access: {
  aud, getIdentity: async () => ({ email }),
} });
const send = (path: string, actor: string | null = editor, body?: unknown, aud?: string, from = origin) => worker.fetch(
  new Request(origin + editorPath + path, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json', origin: from }, body: JSON.stringify(body),
  }), env, actor ? access(actor, aud) : {},
);
const get = async (actor = editor): Promise<EditorState> => (await send('/draft', actor)).json();
const save = (state: EditorState, draft: Draft, actor = editor, operation = crypto.randomUUID()) => send('/draft', actor, {
  operation, actor, baseline: state.baseline, before: state.draft, draft,
});
const apply = (state: EditorState, path: string, actor: string, fields = {}) => send(path, actor, {
  operation: crypto.randomUUID(), actor, baseline: state.baseline, revision: state.revision, ...fields,
});
const editAtk: Edit = { uid: 'A12', field: 'atk', base: 2, value: 3 };
const editDef: Edit = { uid: 'A12', field: 'def', base: 6, value: 8 };
const withEdits = (...edits: Edit[]): Draft => ({ ...emptyDraft(), edits });

describe('卡表共編 HTTP', () => {
  it('在 Worker 靜態資產路由後驗證 Access 簽章、來源與受眾', async () => {
    const issuer = 'https://card-editor-example.cloudflareaccess.com';
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const key = await exportJWK(publicKey);
    const fetchKeys = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      expect(String(url)).toBe(issuer + '/cdn-cgi/access/certs');
      return Response.json({ keys: [{ ...key, kid: 'card-editor-key', alg: 'RS256' }] });
    });
    try {
      const sign = (aud: string, expires: string) => new SignJWT({ email: maintainer })
        .setProtectedHeader({ alg: 'RS256', kid: 'card-editor-key' })
        .setIssuer(issuer).setAudience(aud).setSubject('member').setExpirationTime(expires).sign(privateKey);
      const getWithToken = (token: string) => worker.fetch(new Request(origin + editorPath + '/draft', {
        headers: { 'cf-access-jwt-assertion': token },
      }), { ...env, CARD_EDITOR_TEAM_DOMAIN: issuer }, {});
      const result = await getWithToken(await sign('card-table', '1h'));
      expect(result.status).toBe(200);
      expect(await result.json()).toMatchObject({ actor: maintainer, maintainer: true });
      expect((await getWithToken(await sign('different-audience', '1h'))).status).toBe(403);
      expect((await getWithToken(await sign('card-table', '-1h'))).status).toBe(403);
    } finally {
      fetchKeys.mockRestore();
    }
  });

  it('Cloudflare Access 身分、應用程式、來源和維護權限各自檢查', async () => {
    expect((await send('/draft', null)).status).toBe(403);
    expect((await send('/draft', editor, undefined, 'other')).status).toBe(403);
    expect((await send('/draft', editor, {}, undefined, 'https://other.example.test')).status).toBe(403);
    const state = await get();
    expect(state.maintainer).toBe(false);
    expect((await apply(state, '/clear', editor)).status).toBe(403);
    expect((await apply(state, '/restore', editor, { target: 1 })).status).toBe(403);
    expect((await apply(state, '/draft', editor, { actor: maintainer })).status).toBe(409);
    expect((await send('/login')).headers.get('location')).toBe('/cardTable/?editor=1');
  });

  it('兩人改動不同欄位會併存，修改同欄會保留雲端並回報差異', async () => {
    const first = await get();
    const second = await get(maintainer);
    expect((await save(first, withEdits(editAtk))).status).toBe(200);
    expect((await save(second, withEdits(editDef), maintainer)).status).toBe(200);
    const conflict = await save(second, withEdits({ ...editAtk, value: 4 }), maintainer);
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).conflicts).toMatchObject([{ key: 'A12:atk', cloud: { value: 3 }, mine: { value: 4 } }]);
    expect((await get()).draft.edits).toEqual(expect.arrayContaining([editAtk, editDef]));
  });

  it('刪除與欄位改動衝突，只有維護者可以執行清空和復原', async () => {
    const before = await get();
    expect((await save(before, withEdits(editAtk))).status).toBe(200);
    const deletion = { ...emptyDraft(), deletions: [{ uid: 'A12', id: cardTable.uids.A12 }] };
    expect((await save(before, deletion, maintainer)).status).toBe(409);
    const current = await get(maintainer);
    expect((await apply(current, '/clear', maintainer)).status).toBe(200);
    expect((await get()).draft).toEqual(emptyDraft());
    expect((await apply(await get(maintainer), '/restore', maintainer, { target: 2 })).status).toBe(200);
    expect((await get()).draft.edits).toEqual([editAtk]);
    const history = await (await send('/history')).json();
    expect(history.entries.at(-1)).toMatchObject({ actor: editor, changes: [{ key: 'A12:atk', mine: { value: 3 } }] });
  });

  it('相同離線操作重送時保留原分配編號，而且兩人新增取得不同編號', async () => {
    const first = await get();
    const second = await get(maintainer);
    const uid = 'K' + temporaryNumber;
    const addition = (name: string) => ({ ...emptyDraft(), additions: [{ uid, keyword: { name, group: '名詞', desc: '' } }] });
    const replay = crypto.randomUUID();
    const a = await (await save(first, addition('測試名詞一'), editor, replay)).json();
    const b = await (await save(second, addition('測試名詞二'), maintainer)).json();
    expect(b.mapping[uid]).not.toBe(a.mapping[uid]);
    const repeated = await (await save(first, addition('測試名詞一'), editor, replay)).json();
    expect(repeated.mapping).toEqual(a.mapping);
    expect(repeated.state.revision).toBe(2);
    expect(repeated.state.draft.additions).toHaveLength(2);
  });

  it('匯出帶共編版本，並透過舊版相容的差異檔格式產生正式資料', async () => {
    const before = await get();
    await save(before, withEdits(editAtk));
    const current = await get();
    const response = await apply(current, '/export', editor);
    expect(response.status).toBe(200);
    const { cloudRevision, ...diff } = await response.json();
    expect(cloudRevision).toBe(current.baseline + '-1');
    const { table } = applyDiff(cardTable, diff);
    expect(table.overrides[cardTable.uids.A12].atk).toBe(3);
  });
});

describe('正式卡表發布後的草稿', () => {
  it('已匯入提案被清除，審核期間的後續編輯及撤回會用新的正式值作基準', () => {
    const published = withEdits(editAtk, editDef);
    const { table } = applyDiff(cardTable, { ...published, formatVersion: 1, baseVersion: 'test' });
    const synced = rebaseDraft(withEdits({ ...editAtk, value: 4 }), published, table);
    expect(synced.review).toEqual([]);
    expect(synced.draft.edits).toEqual([{ ...editAtk, base: 3, value: 4 }, { ...editDef, base: 8, value: 6 }]);
    expect(rebaseDraft(published, published, table).draft).toEqual(emptyDraft());
  });

  it('已發布的新增關鍵字在審核期間再修改時，保留後續變更', () => {
    const uid = 'K' + (cardTable.uidSeq.K + 1);
    const keyword = { name: '測試關鍵字', group: '名詞', desc: '第一版' };
    const published = { ...emptyDraft(), additions: [{ uid, keyword }] };
    const { table } = applyDiff(cardTable, { ...published, formatVersion: 1, baseVersion: 'test' });
    const { draft, review } = rebaseDraft({ ...published, additions: [{ uid, keyword: { ...keyword, desc: '第二版' } }] }, published, table);
    expect(review).toEqual([]);
    expect(draft.additions).toEqual([]);
    expect(draft.edits).toEqual([{ uid, field: 'desc', base: '第一版', value: '第二版' }]);
  });
});
