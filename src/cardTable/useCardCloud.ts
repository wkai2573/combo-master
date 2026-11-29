import { useEffect, useRef, useState } from 'react';
import { cardTable } from '../data/cardTableData';
import { emptyDraft, type Addition, type Draft } from '../data/cardTableDraft';
import { additionRecord, baselineKey, draftChanges, editorPath, mergeDraft, rebaseDraft,
  remapNumbers, same, temporaryNumber, type Choice, type DraftConflict, type EditorState, type HistoryEntry } from '../data/cardTableSync';

const storagePrefix = 'combo-master:card-table-cloud:';
export const editorLogin = editorPath + '/login';
export const publicCardTable = 'https://game.tempura.page/combo-master/cardTable/';
function editorLink(configuredUrl?: string) {
  if (configuredUrl) {
    try {
      const url = new URL(configuredUrl);
      if (url.protocol === 'https:') return new URL(editorLogin, url.origin).href;
    } catch { /* 公開卡表仍可使用本機草稿。 */ }
  }
  return import.meta.env.DEV ? editorLogin : undefined;
}
export const publicEditorLogin = editorLink(import.meta.env.VITE_CARD_EDITOR_URL);
const millisecondsBetweenReads = 4000;
const saveDelay = 650;

type Batch = { baseline: string; actor: string; operation: string; before: Draft; draft: Draft };
type Work = { baseline: string; before: Draft; draft: Draft; batch?: Batch; review?: DraftConflict[] };
type Result = { state?: EditorState; conflicts?: DraftConflict[]; error?: string; versionChanged?: boolean;
  applied?: Draft; mapping?: Record<string, string> };
type HistoryPage = { entries: (HistoryEntry & { restorable: boolean })[]; next: number | null };
type ConflictSet = { before: Draft; draft: Draft; state: EditorState; conflicts: DraftConflict[]; fromLegacy?: boolean };
const dirty = (work: Work) => !!work.batch || !!work.review?.length || !same(work.before, work.draft);

function parseWork(raw: string | null): Work | undefined {
  if (!raw) return;
  try {
    const work = JSON.parse(raw) as Work;
    if (work.baseline && work.before && work.draft) return work;
  } catch { /* 本機資料損毀時可重新載入雲端。 */ }
}

async function request<T>(path: string, body?: unknown): Promise<{ status: number; value: T }> {
  const response = await fetch(editorPath + path, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    ...(body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.headers.get('content-type')?.includes('application/json')) throw new Error('無法連到共編服務，請重新登入或稍後再試。');
  return { status: response.status, value: await response.json() as T };
}

function draftWithNewBaseline(work: Work, baseline: string): Work {
  if (work.baseline === baseline) return work;
  const before = rebaseDraft(work.before, work.before, cardTable);
  const desired = rebaseDraft(work.draft, work.before, cardTable);
  const changes = draftChanges(work.before, work.draft);
  const review = desired.review.filter(({ key }) => changes.some((change) => change.key === key));
  return { baseline, before: before.draft, draft: desired.draft, review: [...(work.review ?? []), ...review] };
}

export function temporaryUid(prefix: string) {
  const uuid = crypto.randomUUID().replace(/-/g, '');
  return prefix + (temporaryNumber + Number.parseInt(uuid.slice(0, 11), 16));
}

export function useCardCloud(enabled: boolean) {
  const [state, setState] = useState<EditorState>();
  const [draft, setDraft] = useState(emptyDraft);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const [diskFailed, setDiskFailed] = useState(false);
  const [versionChanged, setVersionChanged] = useState(false);
  const [conflict, setConflict] = useState<ConflictSet>();
  const [recoverable, setRecoverable] = useState<{ key: string; work: Work }[]>([]);
  const [localReview, setLocalReview] = useState<DraftConflict[]>([]);
  const [assigned, setAssigned] = useState<Record<string, string>>({});
  const stateRef = useRef<EditorState>(undefined);
  const workRef = useRef<Work>(undefined);
  const conflictRef = useRef<ConflictSet>(undefined);
  const busy = useRef(false);
  const time = useRef(0);
  const lastRead = useRef(0);
  const tab = useRef('');
  const stopped = useRef(false);

  const storageKey = (actor: string) => storagePrefix + encodeURIComponent(actor) + ':' + tab.current;

  function remember(work: Work) {
    workRef.current = work;
    setDraft(work.draft);
    setPending(dirty(work));
    setLocalReview(work.review ?? []);
    try {
      if (!stateRef.current) return;
      const key = storageKey(stateRef.current.actor);
      if (dirty(work)) localStorage.setItem(key, JSON.stringify(work));
      else localStorage.removeItem(key);
      setDiskFailed(false);
    } catch { setDiskFailed(true); }
  }

  function setConflictSet(next?: ConflictSet) {
    conflictRef.current = next;
    setConflict(next);
  }

  function accept(remote: EditorState) {
    stateRef.current = remote;
    setState(remote);
  }

  function listRecovery(actor: string) {
    try {
      const prefix = storagePrefix + encodeURIComponent(actor) + ':';
      const drafts = Object.keys(localStorage).filter((key) => key.startsWith(prefix) && key !== storageKey(actor))
        .map((key) => ({ key, work: parseWork(localStorage.getItem(key)) }))
        .filter((item): item is { key: string; work: Work } => !!item.work && dirty(item.work));
      setRecoverable(drafts);
    } catch { setDiskFailed(true); }
  }

  function update(next: Draft) {
    const work = workRef.current;
    if (!work) return;
    time.current = Date.now();
    setConflictSet();
    remember({ ...work, draft: next });
  }

  async function tick() {
    if (busy.current || !enabled || stopped.current || conflictRef.current) return;
    const work = workRef.current;
    if (work?.review?.length) return;
    const now = Date.now();
    const sending = work && dirty(work);
    if (sending ? now - time.current < saveDelay : now - lastRead.current < millisecondsBetweenReads) return;
    busy.current = true;
    try {
      const expected = await baselineKey();
      if (work && sending) {
        const batch = work.batch ?? { baseline: work.baseline, actor: stateRef.current!.actor, operation: crypto.randomUUID(), before: work.before, draft: work.draft };
        remember({ ...workRef.current!, batch });
        const { value, status } = await request<Result>('/draft', batch);
        if (value.versionChanged) {
          stopped.current = true;
          setVersionChanged(true);
          throw new Error(value.error);
        }
        const live = workRef.current!;
        const mapping = value.mapping ?? {};
        if (Object.keys(mapping).length) setAssigned(mapping);
        if (status === 409 && value.conflicts && value.state) {
          const from = remapNumbers(live.before, mapping);
          const desired = remapNumbers(live.draft, mapping);
          const conflict = mergeDraft(from, desired, value.state.draft);
          if (!conflict.conflicts.length) {
            remember({ ...live, before: value.state.draft, draft: conflict.draft, batch: undefined });
          } else {
            remember({ ...live, before: from, draft: desired, batch: undefined });
            setConflictSet({ before: from, draft: desired, state: value.state, conflicts: conflict.conflicts });
          }
          accept(value.state);
          setFailure('');
          return;
        }
        if (!value.applied || !value.state) {
          if (status === 400) remember({ ...live, batch: undefined });
          throw new Error(value.error ?? '無法同步草稿。');
        }
        const applied = value.applied;
        const inFlight = mergeDraft(remapNumbers(batch.draft, mapping), remapNumbers(live.draft, mapping), applied);
        accept(value.state);
        if (inFlight.conflicts.length) {
          const before = remapNumbers(batch.draft, mapping);
          const proposed = remapNumbers(live.draft, mapping);
          remember({ ...live, before, draft: proposed, batch: undefined });
          setConflictSet({ before, draft: proposed, state: { ...value.state, draft: applied }, conflicts: inFlight.conflicts });
        } else remember({ baseline: expected, before: applied, draft: inFlight.draft });
      } else {
        lastRead.current = now;
        const { value, status } = await request<EditorState & Result>('/draft');
        if (value.versionChanged || (status === 200 && value.baseline !== expected)) {
          stopped.current = true;
          setVersionChanged(true);
          throw new Error('正式卡表正在更新，請稍後重新載入。');
        }
        if (status !== 200) throw new Error(value.error ?? '請先登入共編卡表。');
        const previous = stateRef.current;
        if (previous && previous.actor !== value.actor) {
          stopped.current = true;
          setVersionChanged(true);
          throw new Error('登入帳號已變更，請重新載入頁面。');
        }
        accept(value);
        if (!workRef.current) {
          let saved: Work | undefined;
          try { saved = parseWork(localStorage.getItem(storageKey(value.actor))); } catch { setDiskFailed(true); }
          remember(saved ? draftWithNewBaseline(saved, expected) : { baseline: expected, before: value.draft, draft: value.draft });
          listRecovery(value.actor);
        } else if (!dirty(workRef.current)) {
          remember({ baseline: expected, before: value.draft, draft: value.draft });
        }
      }
      setFailure('');
    } catch (error) {
      time.current = Date.now() + 2500;
      setFailure(error instanceof Error ? error.message : '目前無法連線，稍後再試。');
    } finally {
      busy.current = false;
    }
  }

  useEffect(() => {
    if (!enabled) return;
    if (!tab.current) {
      // 每個視窗寫自己的備份，關閉視窗後也可以重新載入。
      tab.current = crypto.randomUUID();
    }
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible' || dirty(workRef.current ?? { before: emptyDraft(), draft: emptyDraft(), baseline: '' })) void tick(); }, 350);
    const wake = () => { lastRead.current = 0; time.current = 0; void tick(); };
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [enabled]);

  function resolve(choices: Record<string, Choice>) {
    const open = conflictRef.current;
    if (!open) return false;
    const merged = mergeDraft(open.before, open.draft, open.state.draft, choices);
    if (merged.conflicts.length) return false;
    remember({ baseline: open.state.baseline, before: open.state.draft, draft: merged.draft });
    time.current = Date.now();
    setConflictSet();
    return !!open.fromLegacy;
  }

  function importLegacy(legacy: Draft) {
    const current = stateRef.current;
    const work = workRef.current;
    if (!current || !work || dirty(work)) return false;
    const imported = { ...legacy, additions: legacy.additions.map((entry) => {
      const record = additionRecord(entry);
      const existing = current.draft.additions.find((item) => {
        const other = additionRecord(item);
        return record.type === other.type && record.id === other.id;
      });
      return { ...entry, uid: existing?.uid ?? temporaryUid(entry.uid[0]) };
    }) };
    const before = emptyDraft();
    const merged = mergeDraft(before, imported, current.draft);
    if (merged.conflicts.length) {
      remember({ baseline: current.baseline, before, draft: imported });
      setConflictSet({ before, draft: imported, state: current, conflicts: merged.conflicts, fromLegacy: true });
      return false;
    }
    update(merged.draft);
    return true;
  }

  function restoreLocal(key: string) {
    const current = stateRef.current;
    if (!current || (workRef.current && dirty(workRef.current))) return;
    const saved = recoverable.find((item) => item.key === key);
    if (!saved) return;
    remember(draftWithNewBaseline(saved.work, current.baseline));
    try {
      const newKey = storageKey(current.actor);
      if (localStorage.getItem(newKey) !== null || !dirty(workRef.current!)) localStorage.removeItem(key);
    } catch { setDiskFailed(true); }
    listRecovery(current.actor);
  }

  function localDecision(key: string, choice: Choice) {
    const work = workRef.current;
    if (!work) return;
    const entry = work.review?.find((item) => item.key === key);
    const selected = entry?.mine;
    if (choice === 'mine' && (!selected || typeof selected !== 'object' || !('field' in selected))) return;
    const edit = selected as Draft['edits'][number];
    const draft = choice === 'mine' ? { ...work.draft, edits: [
      ...work.draft.edits.filter((item) => item.uid !== edit.uid || item.field !== edit.field), edit,
    ] } : work.draft;
    remember({ ...work, draft, review: work.review?.filter((item) => item.key !== key) });
  }

  async function command(path: string, data: Record<string, unknown> = {}) {
    const current = stateRef.current;
    if (!current || busy.current || conflictRef.current || (workRef.current && dirty(workRef.current)))
      throw new Error('請先等共編草稿同步完成。');
    busy.current = true;
    try {
      const { status, value } = await request<Result>(path, { baseline: current.baseline, actor: current.actor, revision: current.revision, operation: crypto.randomUUID(), ...data });
      if (status !== 200) {
        if (value.state) {
          accept(value.state);
          if (!workRef.current || !dirty(workRef.current))
            remember({ baseline: value.state.baseline, before: value.state.draft, draft: value.state.draft });
        }
        if (value.conflicts?.length) return value;
        throw new Error(value.error ?? '操作失敗。');
      }
      if (value.state) {
        const live = workRef.current;
        accept(value.state);
        if (!live || !dirty(live)) remember({ baseline: value.state.baseline, before: value.state.draft, draft: value.state.draft });
      }
      return value;
    } finally { busy.current = false; }
  }

  return { state, draft, pending, update, failure, diskFailed, versionChanged, conflict, resolve, recoverable, restoreLocal, assigned,
    localReview, localDecision, importLegacy, command, history: async (before?: number) => {
      const { status, value } = await request<HistoryPage>('/history' + (before ? '?before=' + before : ''));
      if (status !== 200) throw new Error('無法讀取修改紀錄。');
      return value;
    } };
}

export const localDraftSummary = (draft: Draft) => draftChanges(emptyDraft(), draft);
export function changeDescription(value: unknown): string {
  if (value === undefined || value === null) return '無草稿變更';
  if (typeof value === 'string') return value || '空白';
  if (typeof value === 'object' && 'value' in value && 'field' in value) return changeDescription(value.value);
  if (Array.isArray(value)) return value.join('、') || '空白';
  return typeof value === 'object' ? JSON.stringify(value) : String(value);
}
