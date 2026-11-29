import { d1Repo, type D1Like } from './d1';
import { handle } from './handler';
import { editorPath } from '../../src/data/cardTableSync';
import { handleCardEditor } from './cardEditor';

interface Env {
  DB: D1Like;
  /** 問卷的目的網址，設定在 wrangler.toml 的 [vars] */
  FEEDBACK_URL?: string;
  CARD_EDITOR_AUD?: string;
  CARD_EDITOR_MAINTAINERS?: string;
  CARD_EDITOR_DEV_ORIGIN?: string;
}

interface Context {
  access?: { aud: string; getIdentity(): Promise<{ email?: string } | undefined> };
}

// Cloudflare Workers 的進入點：邏輯都在 handler.ts，這裡只把 D1 接上去
export default {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === editorPath || path.startsWith(editorPath + '/')) {
      const access = ctx?.access;
      const identity = env.CARD_EDITOR_AUD && access?.aud === env.CARD_EDITOR_AUD ? await access.getIdentity() : undefined;
      const email = identity?.email?.toLowerCase();
      const maintainers = env.CARD_EDITOR_MAINTAINERS?.toLowerCase().split(',').map((item) => item.trim());
      return handleCardEditor(request, env.DB, email ? { email, maintainer: maintainers?.includes(email) ?? false } : undefined,
        env.CARD_EDITOR_DEV_ORIGIN);
    }
    return handle(request, d1Repo(env.DB), { feedbackUrl: env.FEEDBACK_URL });
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    await env.DB.prepare('DELETE FROM card_editor_history WHERE changed_at < ?')
      .bind(Date.now() - 30 * 24 * 60 * 60 * 1000).run();
  },
};
