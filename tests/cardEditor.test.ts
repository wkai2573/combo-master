import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import worker from '../server/src/cardEditorWorker';
import { cardTable } from '../src/data/cardTableData';
import { applyDiff, emptyDraft, type Draft, type Edit } from '../src/data/cardTableDraft';
import { editorPath, rebaseDraft, temporaryNumber, type EditorState } from '../src/data/cardTableSync';
import { sqliteD1 } from './sqliteD1';

const origin = 'https://card-editor.example.test';
const editor = 'editor-user';
const maintainer = 'maintainer-user';
const sessionName = 'card_editor_session';
let env: Parameters<typeof worker.fetch>[1];
let sessions: Record<string, string>;

/** 假的 GitHub：授權碼對應帳號與倉庫寫入權限。顯示名稱保留大小寫，驗證系統要自己轉小寫 */
const accounts: Record<string, { login: string; push: boolean; outage?: boolean; hidden?: boolean }> = {
  [editor]: { login: 'Editor-User', push: true },
  [maintainer]: { login: 'Maintainer-User', push: true },
  reader: { login: 'Reader', push: false },
  flaky: { login: 'Flaky', push: true, outage: true },
};
const githubCalls: string[] = [];
const githubState = { down: false, revoked: new Set<string>() };

function fakeGithub() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    githubCalls.push(url);
    if (githubState.down && url.startsWith('https://api.github.com/')) throw new TypeError('GitHub 連不上');
    if (url === 'https://github.com/login/oauth/access_token') {
      const form = new URLSearchParams(String(init?.body));
      if (form.get('client_id') !== 'client-id' || form.get('client_secret') !== 'client-secret') return Response.json({ error: 'incorrect_client_credentials' });
      const code = form.get('code') ?? '';
      return Object.hasOwn(accounts, code) ? Response.json({ access_token: 'token-' + code, token_type: 'bearer', scope: '' })
        : Response.json({ error: 'bad_verification_code' });
    }
    const code = new Headers(init?.headers).get('authorization')?.replace('Bearer token-', '') ?? '';
    const account = accounts[code];
    if (!account || githubState.revoked.has(code)) return new Response('{}', { status: 401 });
    if (url === 'https://api.github.com/user') return Response.json({ login: account.login });
    if (url === 'https://api.github.com/repos/wkai2573/combo-master' && account.outage) return new Response('{}', { status: 503 });
    if (url === 'https://api.github.com/repos/wkai2573/combo-master' && account.hidden) return new Response('{}', { status: 404 });
    if (url === 'https://api.github.com/repos/wkai2573/combo-master')
      return Response.json({ permissions: { admin: false, maintain: false, push: account.push, triage: true, pull: true } });
    return new Response('{}', { status: 404 });
  });
}

const cookiesOf = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);
const call = (path: string, init?: RequestInit) => worker.fetch(new Request(origin + editorPath + path, init), env);

async function startLogin() {
  const response = await call('/login');
  return { response, state: new URL(response.headers.get('location') ?? origin).searchParams.get('state') ?? '', cookie: cookiesOf(response).join('; ') };
}

async function signIn(code: string) {
  const { state, cookie } = await startLogin();
  const response = await call(`/callback?code=${code}&state=${state}`, { headers: { cookie } });
  return { response, session: cookiesOf(response).find((item) => item.startsWith(sessionName + '=') && !item.endsWith('=')) };
}

beforeEach(async () => {
  githubCalls.length = 0;
  githubState.down = false;
  githubState.revoked.clear();
  for (const [code, account] of Object.entries(accounts)) Object.assign(account, { push: code !== 'reader', outage: code === 'flaky', hidden: false });
  fakeGithub();
  env = { DB: sqliteD1(['0003-card-editor.sql', '0004-card-editor-remove-history.sql', '0005-card-editor-record-operations.sql', '0006-card-editor-authors.sql']), GITHUB_CLIENT_ID: 'client-id', GITHUB_CLIENT_SECRET: 'client-secret',
    CARD_EDITOR_SESSION_KEY: 'test-session-key-for-card-editor', CARD_EDITOR_MAINTAINERS: 'Maintainer-User' };
  sessions = {};
  for (const code of [editor, maintainer, 'reader']) sessions[code] = (await signIn(code)).session ?? '';
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** 像瀏覽器一樣：伺服器換發新的工作階段 Cookie 時，之後的請求改用新的 */
const send = async (path: string, actor: string | null = editor, body?: unknown, from = origin) => {
  const response = await call(path, {
    headers: { ...(actor && sessions[actor] ? { cookie: sessions[actor] } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json', origin: from }) },
    ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
  });
  const renewed = cookiesOf(response).find((item) => item.startsWith(sessionName + '=') && !item.endsWith('='));
  if (actor && renewed) sessions[actor] = renewed;
  return response;
};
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

describe('GitHub 登入', () => {
  it('登入頁導向 GitHub 授權，附上 state 並在 Cookie 留下同一個值', async () => {
    const { response, state, cookie } = await startLogin();
    const location = new URL(response.headers.get('location')!);
    expect(response.status).toBe(302);
    expect(location.origin + location.pathname).toBe('https://github.com/login/oauth/authorize');
    expect(location.searchParams.get('client_id')).toBe('client-id');
    expect(location.searchParams.get('redirect_uri')).toBe(origin + editorPath + '/callback');
    expect(state.length).toBeGreaterThanOrEqual(16);
    expect(cookie).toContain(state);
    expect(response.headers.getSetCookie().join(';')).toMatch(/HttpOnly/i);
  });

  it('登入後取得 90 天的 HttpOnly 工作階段，並可編輯；修改紀錄端點已移除', async () => {
    const { response, session } = await signIn(editor);
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/cardTable/');
    const header = response.headers.getSetCookie().find((item) => item.startsWith(sessionName + '='))!;
    expect(header).toMatch(/HttpOnly/i);
    expect(header).toMatch(/Secure/i);
    expect(header).toMatch(/SameSite=Lax/i);
    expect(header).toContain(`Max-Age=${90 * 24 * 60 * 60}`);
    expect(session).toBeTruthy();
    const state = await get();
    expect(state).toMatchObject({ actor: editor, maintainer: false });
    expect((await save(state, withEdits(editAtk))).status).toBe(200);
    expect((await send('/history')).status).toBe(404);
    expect((await send('/restore', maintainer, {})).status).toBe(404);
  });

  it('回呼的 state 不符或沒有登入前的 state 時拒絕，也不發工作階段', async () => {
    const { state, cookie } = await startLogin();
    const wrong = await call(`/callback?code=${editor}&state=${state}x`, { headers: { cookie } });
    expect(wrong.status).toBe(403);
    expect(cookiesOf(wrong).find((item) => item.startsWith(sessionName + '='))).toBeUndefined();
    expect((await call(`/callback?code=${editor}&state=${state}`)).status).toBe(403);
  });

  it('授權碼無效時拒絕登入', async () => {
    const { response, session } = await signIn('bad-code');
    expect(response.status).toBe(403);
    expect(session).toBeUndefined();
  });

  it('GitHub 暫時查不到倉庫權限時回報稍後再試，不把錯誤判定存成 90 天的唯讀工作階段', async () => {
    const { response, session } = await signIn('flaky');
    expect(response.status).toBe(502);
    expect(session).toBeUndefined();
  });

  it('登出會清除工作階段，之後的操作被拒絕', async () => {
    expect((await send('/draft')).status).toBe(200);
    const response = await send('/logout', editor, {});
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().find((item) => item.startsWith(sessionName + '='))).toMatch(/Max-Age=0/);
    sessions.signedOut = '';
    expect((await send('/draft', 'signedOut')).status).toBe(403);
  });
});

describe('唯讀瀏覽與登入狀態', () => {
  const me = async (actor: string | null) => (await send('/me', actor)).json();

  it('任何人都能查詢登入狀態：未登入、沒有編輯權、編輯者與維護者各自回報，且不含草稿', async () => {
    const anonymous = await send('/me', null);
    expect(anonymous.status).toBe(200);
    expect(await anonymous.json()).toEqual({ login: null, canEdit: false, maintainer: false });
    expect(await me('reader')).toEqual({ login: 'reader', canEdit: false, maintainer: false });
    expect(await me(editor)).toEqual({ login: editor, canEdit: true, maintainer: false });
    expect(await me(maintainer)).toEqual({ login: maintainer, canEdit: true, maintainer: true });
  });

  it('工作階段被竄改或過期時回報未登入，而不是錯誤', async () => {
    sessions.forged = sessions[editor].slice(0, -2) + 'AA';
    expect(await me('forged')).toMatchObject({ login: null, canEdit: false });
  });

  it('被移出共同編輯者的人仍能查詢狀態與瀏覽，只是不能編輯', async () => {
    accounts[editor].push = false;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 7 * 60 * 60 * 1000);
    expect(await me(editor)).toEqual({ login: editor, canEdit: false, maintainer: false });
    expect((await send('/draft')).status).toBe(403);
  });

  it('未登入者與非編輯者都讀不到共用草稿與修改紀錄', async () => {
    const state = await get();
    await save(state, withEdits(editAtk));
    for (const actor of [null, 'reader']) {
      for (const path of ['/draft', '/history']) {
        const response = await send(path, actor);
        expect(response.status).toBe(403);
        expect(JSON.stringify(await response.json())).not.toContain('atk');
      }
    }
  });

  it('共編網址的首頁導向卡表頁，卡表頁本身直接提供給任何人', async () => {
    const assets = { fetch: vi.fn(async () => new Response('卡表頁')) };
    const open = (path: string) => worker.fetch(new Request(origin + path), { ...env, ASSETS: assets });
    const home = await open('/');
    expect(home.status).toBe(302);
    expect(home.headers.get('location')).toBe('/cardTable/');
    const page = await open('/cardTable/');
    expect(page.status).toBe(200);
    expect(await page.text()).toBe('卡表頁');
  });
});

describe('權限複查', () => {
  const hour = 60 * 60 * 1000;
  const later = (ms: number) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + ms);
  };
  const permissionChecks = () => githubCalls.filter((url) => url.endsWith('/repos/wkai2573/combo-master')).length;
  const canWrite = async () => (await save(await get(), withEdits(editAtk))).status === 200;

  it('6 小時內不重複向 GitHub 查詢，超過後查一次、換發新的工作階段並照常編輯', async () => {
    githubCalls.length = 0;
    later(5 * hour + 59 * 60 * 1000);
    expect((await send('/draft')).status).toBe(200);
    expect((await send('/draft')).status).toBe(200);
    expect(permissionChecks()).toBe(0);
    later(2 * 60 * 1000);
    expect((await send('/draft')).status).toBe(200);
    expect(permissionChecks()).toBe(1);
    later(hour);
    expect((await send('/draft')).status).toBe(200);
    expect(permissionChecks()).toBe(1);
  });

  it('超過 6 小時後，已被移出共同編輯者的人無法再寫入，且維護者資格一併失效', async () => {
    expect(await canWrite()).toBe(true);
    accounts[maintainer].push = false;
    accounts[editor].push = false;
    later(6 * hour + 1000);
    expect((await send('/draft', maintainer)).status).toBe(403);
    expect((await save(await get(maintainer), withEdits(editDef), maintainer)).status).toBe(403);
    expect((await send('/clear', maintainer, {})).status).toBe(403);
    expect((await send('/draft')).status).toBe(403);
  });

  it('權杖被撤銷時同樣降級', async () => {
    githubState.revoked.add(editor);
    later(7 * hour);
    expect((await send('/draft')).status).toBe(403);
  });

  it('GitHub 連不上時沿用上次結果，最多再撐 24 小時，超過就降級，恢復後自動復原', async () => {
    githubState.down = true;
    later(7 * hour);
    expect(await canWrite()).toBe(true);
    later(22 * hour);
    expect((await send('/draft')).status).toBe(200);
    later(2 * hour);
    expect((await send('/draft')).status).toBe(403);
    githubState.down = false;
    expect(await canWrite()).toBe(true);
  });

  it('倉庫對這個人回報找不到時視為已失去存取權，立即降級', async () => {
    accounts[editor].hidden = true;
    later(7 * hour);
    expect((await send('/draft')).status).toBe(403);
  });

  it('GitHub 回報伺服器錯誤時同樣視為暫時連不上，不立刻降級', async () => {
    accounts[editor].outage = true;
    later(7 * hour);
    expect(await canWrite()).toBe(true);
  });
});

describe('卡表共編 HTTP', () => {
  it('移除舊快照時保留操作去重資料，並停止提供歷史資料表', async () => {
    const legacyDb = sqliteD1(['0003-card-editor.sql']);
    env.DB = legacyDb;
    const operation = crypto.randomUUID();
    const draft = withEdits(editAtk);
    await legacyDb.prepare('INSERT INTO card_editor_history (revision, baseline, actor, changed_at, operation, numbers, previous, draft) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(1, 'old-baseline', 'editor-user', Date.now(), operation, JSON.stringify({ A999: 'A12' }), '{}', '{}').run();

    for (const file of ['0004-card-editor-remove-history.sql', '0006-card-editor-authors.sql'])
      legacyDb.exec(readFileSync(new URL('../server/migrations/' + file, import.meta.url), 'utf8'));

    expect(await legacyDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'card_editor_history'").first()).toBeNull();
    expect((await send('/history')).status).toBe(404);
    const before = await get();
    const repeated = await (await save(before, draft, editor, operation)).json();
    expect(repeated.state.revision).toBe(0);
    expect(repeated.state.draft).toEqual(emptyDraft());
    expect(repeated.mapping).toEqual({ A999: 'A12' });
  });

  it('操作紀錄隨草稿更新同一筆寫入，遷移 0005 可重複執行', async () => {
    const db = env.DB as ReturnType<typeof sqliteD1>;
    const migration = readFileSync(new URL('../server/migrations/0005-card-editor-record-operations.sql', import.meta.url), 'utf8');
    db.exec(migration);
    const operation = crypto.randomUUID();
    const before = await get();
    const first = await (await save(before, withEdits(editAtk), editor, operation)).json();
    const stored = await db.prepare('SELECT numbers FROM card_editor_operations WHERE actor = ? AND operation = ?').bind(editor, operation).first<{ numbers: string }>();
    expect(stored && JSON.parse(stored.numbers)).toEqual(first.mapping ?? {});
    const repeated = await (await save(before, withEdits(editAtk), editor, operation)).json();
    expect(repeated.state.revision).toBe(first.state.revision);
    expect(repeated.mapping).toEqual(first.mapping ?? {});
    await db.prepare('UPDATE card_editor SET changed_at = changed_at + 1, operation = ?, actor = ?').bind('x'.repeat(36), 'trigger-user').run();
    expect(await db.prepare('SELECT 1 AS found FROM card_editor_operations WHERE actor = ?').bind('trigger-user').first()).not.toBeNull();
  });

  it('未登入、工作階段遭竄改或過期時都被拒絕', async () => {
    expect((await send('/draft', null)).status).toBe(403);
    expect((await send('/draft', null, {})).status).toBe(403);
    const real = sessions[editor];
    sessions.forged = real.slice(0, -2) + (real.endsWith('AA') ? 'BB' : 'AA');
    expect((await send('/draft', 'forged')).status).toBe(403);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 91 * 24 * 60 * 60 * 1000);
    expect((await send('/draft')).status).toBe(403);
  });

  it('沒有倉庫寫入權限的帳號登入後，所有讀寫端點都被拒絕', async () => {
    expect(sessions.reader).toBeTruthy();
    const state = await get(editor);
    expect((await send('/draft', 'reader')).status).toBe(403);
    expect((await send('/history', 'reader')).status).toBe(403);
    expect((await save(state, withEdits(editAtk), 'reader')).status).toBe(403);
    expect((await apply(state, '/export', 'reader')).status).toBe(403);
  });

  it('維護者以帳號清單認定且不分大小寫，一般編輯者不能清空或復原，來源不符的寫入被拒', async () => {
    const state = await get();
    expect(state.maintainer).toBe(false);
    expect(await get(maintainer)).toMatchObject({ actor: maintainer, maintainer: true });
    expect((await apply(state, '/clear', editor)).status).toBe(403);
    expect((await apply(state, '/restore', editor, { target: 1 })).status).toBe(404);
    expect((await send('/draft', editor, {}, 'https://other.example.test')).status).toBe(403);
    expect((await apply(state, '/draft', editor, { actor: maintainer })).status).toBe(409);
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

  it('草稿記錄每個項目最後是誰動過；沒動到的項目保留原作者，清空後移除', async () => {
    const first = await get();
    expect(first.authors).toEqual({});
    expect((await save(first, withEdits(editAtk))).status).toBe(200);
    expect((await get()).authors).toEqual({ A12: editor });

    const second = await get(maintainer);
    expect((await save(second, withEdits(editAtk, editDef), maintainer)).status).toBe(200);
    expect((await get()).authors).toEqual({ A12: maintainer });

    const third = await get();
    const unrelated = { ...emptyDraft(), deletions: [{ uid: 'A13', id: cardTable.uids.A13 }] };
    expect((await save(third, { ...withEdits(editAtk, editDef), deletions: unrelated.deletions })).status).toBe(200);
    expect((await get()).authors).toEqual({ A12: maintainer, A13: editor });

    expect((await apply(await get(maintainer), '/clear', maintainer)).status).toBe(200);
    expect((await get()).authors).toEqual({});
  });

  it('刪除與欄位改動衝突，只有維護者可以清空草稿；修改快照不再提供查詢或復原', async () => {
    const before = await get();
    expect((await save(before, withEdits(editAtk))).status).toBe(200);
    const deletion = { ...emptyDraft(), deletions: [{ uid: 'A12', id: cardTable.uids.A12 }] };
    expect((await save(before, deletion, maintainer)).status).toBe(409);
    const current = await get(maintainer);
    expect((await apply(current, '/clear', maintainer)).status).toBe(200);
    expect((await get()).draft).toEqual(emptyDraft());
    expect((await apply(await get(maintainer), '/restore', maintainer, { target: 2 })).status).toBe(404);
    expect((await send('/history')).status).toBe(404);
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
