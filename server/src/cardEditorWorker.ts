import { editorPath } from '../../src/data/cardTableSync';
import { handleCardEditor } from './cardEditor';
import { handleAuth, identify, type AuthEnv } from './cardEditorAuth';
import type { D1Like } from './d1';

interface Env extends AuthEnv {
  DB: D1Like;
  ASSETS?: { fetch(request: Request): Promise<Response> };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith(editorPath + '/')) {
      return await handleAuth(request, env)
        ?? handleCardEditor(request, env.DB, await identify(request, env), env.CARD_EDITOR_DEV_ORIGIN);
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
