import { useEffect, useState } from 'react';
import { editorPath } from '../data/cardTableSync';

/**
 * 目前這個瀏覽器在共編服務的登入狀態，一律由伺服器回報，頁面只依它決定能不能編輯。
 * - loading：還在確認，先當唯讀
 * - ready：連得到共編服務。canEdit 為 false 時是未登入或不是共同編輯者，唯讀
 * - unavailable：這個網址沒有共編服務（例如隨遊戲部署的公開頁）
 */
export type EditorSession = {
  status: 'loading' | 'ready' | 'unavailable'; login: string | null; canEdit: boolean; maintainer: boolean;
  /** 這個頁面開著的期間曾經可以編輯，現在不行了（權限被移除或登入失效） */
  lostEdit: boolean;
};

const loading: EditorSession = { status: 'loading', login: null, canEdit: false, maintainer: false, lostEdit: false };
const unavailable: EditorSession = { ...loading, status: 'unavailable' };

async function readSession(): Promise<EditorSession | 'failed'> {
  try {
    const response = await fetch(editorPath + '/me', { credentials: 'same-origin', cache: 'no-store', redirect: 'error' });
    if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) return 'failed';
    const value: unknown = await response.json();
    if (!value || typeof value !== 'object' || !('canEdit' in value) || typeof value.canEdit !== 'boolean') return 'failed';
    const { login, canEdit } = value as { login?: unknown; canEdit: boolean; maintainer?: unknown };
    return { status: 'ready', login: typeof login === 'string' ? login : null, canEdit, lostEdit: false,
      maintainer: canEdit && (value as { maintainer?: unknown }).maintainer === true };
  } catch {
    return 'failed';
  }
}

const sameSession = (a: EditorSession, b: EditorSession) =>
  a.status === b.status && a.login === b.login && a.canEdit === b.canEdit && a.maintainer === b.maintainer && a.lostEdit === b.lostEdit;
/** 頁面開著時重新確認登入狀態的間隔 */
const pollEvery = 60_000;

export function useEditorSession(): EditorSession {
  const [session, setSession] = useState(loading);
  useEffect(() => {
    let alive = true;
    let latest = 0;
    const refresh = () => {
      const request = ++latest;
      void readSession().then((result) => {
        // 較早送出的請求比較晚回來時不採用，避免舊結果蓋掉新的
        if (!alive || request !== latest) return;
        // 已經連上過的服務暫時讀不到時，維持原狀態，避免瞬間跳回沒有共編的模式
        setSession((previous) => {
          const base = result === 'failed' ? previous.status === 'ready' ? previous : unavailable : result;
          const next = base.canEdit || !(previous.canEdit || previous.lostEdit) ? base : { ...base, lostEdit: true };
          return sameSession(previous, next) ? previous : next;
        });
      });
    };
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, pollEvery);
    refresh();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', refresh);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', refresh);
    };
  }, []);
  return session;
}

/** 登出成功才重新載入頁面，回到未登入的唯讀狀態。失敗時不動畫面並回傳 false，讓使用者知道還沒登出 */
export async function signOut(): Promise<boolean> {
  try {
    const response = await fetch(editorPath + '/logout', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: '{}' });
    if (!response.ok) return false;
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}
