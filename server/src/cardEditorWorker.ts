import { createRemoteJWKSet, jwtVerify } from 'jose';
import { editorPath } from '../../src/data/cardTableSync';
import { handleCardEditor, type EditorIdentity } from './cardEditor';
import type { D1Like } from './d1';

interface Env {
  DB: D1Like;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  CARD_EDITOR_AUD?: string;
  CARD_EDITOR_TEAM_DOMAIN?: string;
  CARD_EDITOR_MAINTAINERS?: string;
  CARD_EDITOR_DEV_ORIGIN?: string;
}

interface Context {
  access?: { aud: string; getIdentity(): Promise<{ email?: string } | undefined> };
}

const signingKeys = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

async function identify(request: Request, env: Env, ctx: Context): Promise<EditorIdentity | undefined> {
  const audience = env.CARD_EDITOR_AUD;
  if (!audience) return;
  const access = ctx.access;
  let email: string | undefined;
  if (access?.aud === audience) {
    email = (await access.getIdentity())?.email;
  } else {
    const token = request.headers.get('cf-access-jwt-assertion');
    const issuer = env.CARD_EDITOR_TEAM_DOMAIN;
    if (!token || !issuer || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)) return;
    let keys = signingKeys.get(issuer);
    if (!keys) {
      keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer));
      signingKeys.set(issuer, keys);
    }
    try {
      const { payload } = await jwtVerify(token, keys, { issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'sub'] });
      if (typeof payload.email === 'string') email = payload.email;
    } catch {
      return;
    }
  }
  if (!email) return;
  const actor = email.toLowerCase();
  const maintainers = env.CARD_EDITOR_MAINTAINERS?.toLowerCase().split(',').map((item) => item.trim());
  return { email: actor, maintainer: maintainers?.includes(actor) ?? false };
}

export default {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith(editorPath + '/')) {
      return handleCardEditor(request, env.DB, await identify(request, env, ctx), env.CARD_EDITOR_DEV_ORIGIN);
    }
    if (url.pathname === '/' || (url.pathname === '/cardTable/' && url.searchParams.get('editor') !== '1')) {
      return new Response(null, { status: 302, headers: { location: editorPath + '/login', 'cache-control': 'no-store' } });
    }
    return env.ASSETS?.fetch(request) ?? new Response('找不到頁面。', { status: 404 });
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await env.DB.prepare('DELETE FROM card_editor_history WHERE changed_at < ?')
      .bind(Date.now() - 30 * 24 * 60 * 60 * 1000).run();
  },
};
