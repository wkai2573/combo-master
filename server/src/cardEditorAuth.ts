import { editorPath } from '../../src/data/cardTableSync';
import type { EditorIdentity } from './cardEditor';

/** 卡表共編的 GitHub 登入：授權碼流程、加密的工作階段 Cookie、倉庫權限判斷 */
export interface AuthEnv {
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  CARD_EDITOR_SESSION_KEY?: string;
  CARD_EDITOR_MAINTAINERS?: string;
  CARD_EDITOR_DEV_ORIGIN?: string;
}

export const repository = 'wkai2573/combo-master';
export const sessionCookie = 'card_editor_session';
const stateCookie = 'card_editor_state';
export const sessionSeconds = 90 * 24 * 60 * 60;
const stateSeconds = 10 * 60;
/** 超過這段時間才向 GitHub 重新確認權限；GitHub 連不上時，再多沿用上次結果這麼久，之後降為唯讀 */
export const recheckAfter = 6 * 60 * 60 * 1000;
export const staleGrace = 24 * 60 * 60 * 1000;
const afterLogin = '/cardTable/?editor=1';

/** 工作階段內容。token 是使用者本人的 GitHub 憑證，只存在加密的 Cookie 裡，用來之後複查權限 */
export type Session = { login: string; token: string; canEdit: boolean; checkedAt: number; expires: number };

const encoder = new TextEncoder();
const toBase64Url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromBase64Url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (char) => char.charCodeAt(0));

async function sessionKey(secret: string) {
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', encoder.encode(secret)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

async function seal(session: Session, secret: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await sessionKey(secret), encoder.encode(JSON.stringify(session)));
  return toBase64Url(iv) + '.' + toBase64Url(new Uint8Array(data));
}

async function unseal(value: string, secret: string): Promise<Session | undefined> {
  const [iv, data] = value.split('.');
  if (!iv || !data) return;
  try {
    const text = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64Url(iv) }, await sessionKey(secret), fromBase64Url(data));
    const session = JSON.parse(new TextDecoder().decode(text)) as Session;
    if (typeof session.login === 'string' && typeof session.token === 'string' && typeof session.canEdit === 'boolean'
      && typeof session.checkedAt === 'number' && typeof session.expires === 'number') return session;
  } catch { /* 竄改或金鑰不符的 Cookie 視為沒有登入。 */ }
}

function cookieValue(request: Request, name: string) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
}

const cookie = (name: string, value: string, seconds: number) =>
  `${name}=${value}; Path=${editorPath}; HttpOnly; Secure; SameSite=Lax; Max-Age=${seconds}`;

const json = (value: unknown, status = 200, cookies: string[] = []) => {
  const headers = new Headers({ 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' });
  for (const item of cookies) headers.append('set-cookie', item);
  return Response.json(value, { status, headers });
};

/** GitHub 卡住不回應時不要拖住整個請求：逾時視同暫時連不上 */
const githubTimeout = 8000;

const github = (url: string, token: string) => fetch(url, { signal: AbortSignal.timeout(githubTimeout), headers: {
  accept: 'application/vnd.github+json', authorization: 'Bearer ' + token, 'user-agent': 'combo-master-card-editor', 'x-github-api-version': '2022-11-28',
} });

/** GitHub 明確拒絕了這個憑證（例如使用者撤銷授權）。和暫時連不上不同，要立刻降級 */
export class GithubRejected extends Error {}

/** 以使用者本人的憑證查他們對本倉庫的權限；push 以上才算共同編輯者。查不到權限欄位時視為沒有權限 */
export async function repositoryAccess(token: string): Promise<{ login: string; canEdit: boolean }> {
  const [user, repo] = await Promise.all([github('https://api.github.com/user', token), github('https://api.github.com/repos/' + repository, token)]);
  // 憑證失效，或倉庫對這個人回報找不到（失去存取權）：明確的拒絕，不是暫時連不上
  if (user.status === 401 || repo.status === 401 || repo.status === 404) throw new GithubRejected('GitHub 拒絕了這個憑證。');
  if (!user.ok) throw new Error('GitHub 拒絕了這次登入。');
  const login = ((await user.json()) as { login?: unknown }).login;
  if (typeof login !== 'string' || !login) throw new Error('GitHub 沒有回傳帳號。');
  // GitHub 暫時出錯不等於沒有權限：直接失敗，不要把錯誤判定存進長效的工作階段
  if (!repo.ok) throw new Error('GitHub 暫時查不到倉庫權限。');
  const permissions = ((await repo.json()) as { permissions?: { push?: unknown } }).permissions;
  return { login: login.toLowerCase(), canEdit: permissions?.push === true };
}

const configured = (env: AuthEnv) => !!(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.CARD_EDITOR_SESSION_KEY);

/** /login、/callback、/logout。不是登入路徑時回傳 undefined，交給卡表共編處理 */
export async function handleAuth(request: Request, env: AuthEnv): Promise<Response | undefined> {
  const url = new URL(request.url);
  const path = url.pathname.slice(editorPath.length);
  if (!['/login', '/callback', '/logout'].includes(path)) return;
  if (!configured(env)) return json({ error: '卡表共編的登入尚未設定。' }, 503);

  if (path === '/logout') {
    const origin = request.headers.get('origin');
    const sameOrigin = origin === url.origin || (origin === env.CARD_EDITOR_DEV_ORIGIN && ['localhost', '127.0.0.1'].includes(url.hostname));
    if (request.method !== 'POST' || !sameOrigin) return json({ error: '請從卡表頁登出。' }, 403);
    return json({ ok: true }, 200, [cookie(sessionCookie, '', 0)]);
  }
  if (request.method !== 'GET') return json({ error: '找不到操作。' }, 404);

  if (path === '/login') {
    const state = toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
    const authorize = new URL('https://github.com/login/oauth/authorize');
    authorize.searchParams.set('client_id', env.GITHUB_CLIENT_ID!);
    authorize.searchParams.set('redirect_uri', url.origin + editorPath + '/callback');
    authorize.searchParams.set('state', state);
    authorize.searchParams.set('allow_signup', 'false');
    return new Response(null, { status: 302, headers: new Headers([
      ['location', authorize.href], ['cache-control', 'private, no-store'], ['set-cookie', cookie(stateCookie, state, stateSeconds)],
    ]) });
  }

  const expected = cookieValue(request, stateCookie);
  const code = url.searchParams.get('code');
  if (!expected || url.searchParams.get('state') !== expected || !code) return json({ error: '登入已逾時或來源不符，請重新登入。' }, 403, [cookie(stateCookie, '', 0)]);
  try {
    const exchange = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      signal: AbortSignal.timeout(githubTimeout),
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'combo-master-card-editor' },
      body: new URLSearchParams({ client_id: env.GITHUB_CLIENT_ID!, client_secret: env.GITHUB_CLIENT_SECRET!, code,
        redirect_uri: url.origin + editorPath + '/callback' }).toString(),
    });
    const token = ((await exchange.json()) as { access_token?: unknown }).access_token;
    if (typeof token !== 'string' || !token) return json({ error: 'GitHub 授權失敗，請重新登入。' }, 403, [cookie(stateCookie, '', 0)]);
    const access = await repositoryAccess(token);
    const now = Date.now();
    const session: Session = { ...access, token, checkedAt: now, expires: now + sessionSeconds * 1000 };
    return new Response(null, { status: 302, headers: new Headers([
      ['location', afterLogin], ['cache-control', 'private, no-store'],
      ['set-cookie', cookie(sessionCookie, await seal(session, env.CARD_EDITOR_SESSION_KEY!), sessionSeconds)],
      ['set-cookie', cookie(stateCookie, '', 0)],
    ]) });
  } catch {
    return json({ error: '暫時無法連到 GitHub，請稍後再試。' }, 502, [cookie(stateCookie, '', 0)]);
  }
}

/**
 * 由工作階段 Cookie 還原身分。沒有登入、被竄改或過期都回傳空的結果。
 * 權限超過 6 小時沒確認就向 GitHub 複查：結果有變時 setCookie 是要換發給瀏覽器的新工作階段。
 * GitHub 暫時連不上就沿用上次結果，超過寬限期才降為唯讀（不寫回 Cookie，下次請求再試）
 */
export async function identify(request: Request, env: AuthEnv): Promise<{ identity?: EditorIdentity; setCookie?: string }> {
  const value = cookieValue(request, sessionCookie);
  const secret = env.CARD_EDITOR_SESSION_KEY;
  if (!value || !secret) return {};
  const session = await unseal(value, secret);
  const now = Date.now();
  if (!session || session.expires <= now) return {};

  let current = session;
  let renewed: Session | undefined;
  if (now - session.checkedAt >= recheckAfter) {
    try {
      renewed = { ...session, ...await repositoryAccess(session.token), checkedAt: now };
    } catch (error) {
      if (error instanceof GithubRejected) renewed = { ...session, canEdit: false, checkedAt: now };
      else if (now - session.checkedAt >= recheckAfter + staleGrace) current = { ...session, canEdit: false };
    }
    if (renewed) current = renewed;
  }
  const maintainers = env.CARD_EDITOR_MAINTAINERS?.toLowerCase().split(',').map((item) => item.trim()) ?? [];
  return {
    identity: { login: current.login, canEdit: current.canEdit, maintainer: current.canEdit && maintainers.includes(current.login) },
    setCookie: renewed && cookie(sessionCookie, await seal(renewed, secret), Math.ceil((renewed.expires - now) / 1000)),
  };
}
