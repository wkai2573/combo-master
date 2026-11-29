import { useEffect, useState } from 'react';
import { cardTable } from '../data/cardTableData';
import { fieldLabels, orderLists, parseDiff, realignDraft, type Draft, type Field, type OrderList } from '../data/cardTableDraft';
import type { Choice, DraftConflict } from '../data/cardTableSync';
import { changeDescription, editorLogin, localDraftSummary, publicCardTable, useCardCloud } from './useCardCloud';

type Cloud = ReturnType<typeof useCardCloud>;
const canApply = (change: DraftConflict) => !!change.mine && typeof change.mine === 'object' && 'field' in change.mine;
function label(key: string) {
  const [uid, field] = key.split(':');
  return (orderLists[uid as OrderList] ?? uid) + (field ? ' · ' + (fieldLabels[field as Field] ?? field) : '');
}

function Change({ item }: { item: DraftConflict }) {
  return <><strong>{label(item.key)}</strong> {changeDescription(item.base)} → {changeDescription(item.mine)}</>;
}

export function CloudDraftPanel({ cloud, legacy }: { cloud: Cloud; legacy: Draft }) {
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [preview, setPreview] = useState(false);
  const [draftFile, setDraftFile] = useState<{ name: string; draft: Draft; invalidated: number }>();
  const [imported, setImported] = useState(false);
  const [message, setMessage] = useState('');
  const [history, setHistory] = useState<Awaited<ReturnType<Cloud['history']>>>();
  const [showHistory, setShowHistory] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [restore, setRestore] = useState<{ revision: number; target: number; conflicts: DraftConflict[] }>();
  const [restoreChoices, setRestoreChoices] = useState<Record<string, Choice>>({});
  useEffect(() => { setChoices({}); }, [cloud.conflict]);

  async function historyPage(before?: number) {
    try {
      const next = await cloud.history(before);
      setHistory((previous) => before && previous ? { ...next, entries: [...previous.entries, ...next.entries] } : next);
      setShowHistory(true);
    } catch (error) { setMessage(String(error)); }
  }

  const markImported = () => {
    setImported(true);
    try { localStorage.setItem('combo-master:card-table-imported:' + cloud.state?.actor, '1'); } catch { /* 仍保留原草稿。 */ }
  };
  const alreadyImported = (() => {
    if (imported) return true;
    try { return localStorage.getItem('combo-master:card-table-imported:' + cloud.state?.actor) === '1'; } catch { return false; }
  })();
  const legacyChanges = localDraftSummary(legacy);
  const fileChanges = draftFile ? localDraftSummary(draftFile.draft) : [];
  const ready = !cloud.pending && !cloud.failure && !restoring;

  async function previewFile(file: File) {
    setDraftFile(undefined);
    setMessage('');
    try {
      if (file.size > 280_000) throw new Error('差異檔超出共編草稿的容量。');
      const diff = parseDiff(JSON.parse(await file.text()));
      const { draft, invalidated } = realignDraft(cardTable, diff);
      setDraftFile({ name: file.name, draft, invalidated: invalidated.length });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : '讀取差異檔失敗。');
    }
  }

  async function command(path: string, data: Record<string, unknown>) {
    try {
      setMessage('');
      setRestoring(true);
      const result = await cloud.command(path, data);
      if (path === '/restore' && result.conflicts && result.state) {
        setRestore({ revision: result.state.revision, target: data.target as number, conflicts: result.conflicts });
        setRestoreChoices({});
        return;
      }
      setRestore(undefined);
      if (showHistory) await historyPage();
    } catch (error) {
      setRestore(undefined);
      setMessage(error instanceof Error ? error.message : String(error));
    }
    finally { setRestoring(false); }
  }

  return <section className="ct-notice ct-cloud" aria-label="共編草稿">
    <div className="ct-actions">
      <strong>共編草稿</strong>
      <span role="status">{cloud.pending ? '等待同步' : cloud.state && !cloud.failure ? '已同步' : '正在連線'}</span>
      {cloud.state && <span className="muted">第 {cloud.state.revision} 版</span>}
      {cloud.state && <button onClick={() => showHistory ? setShowHistory(false) : void historyPage()}>{showHistory ? '收起修改紀錄' : '修改紀錄'}</button>}
      <a href={editorLogin}>重新登入</a>
      <a href={import.meta.env.DEV ? '?' : publicCardTable}>返回公開卡表</a>
    </div>
    {cloud.failure && <p role="alert">{cloud.failure} {cloud.versionChanged && <button onClick={() => location.reload()}>重新載入</button>}</p>}
    {cloud.diskFailed && <p role="alert">瀏覽器無法保留未同步改動。連線恢復前請保持此頁開啟。</p>}
    {message && <p role="alert">{message}</p>}
    {cloud.state && <div>
      <label>從公開卡表匯入差異檔 <input type="file" accept=".json,application/json" disabled={!ready} onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) void previewFile(file);
      }} /></label>
      {draftFile && <div>
        <strong>{draftFile.name}</strong>
        {draftFile.invalidated > 0 && <p>{draftFile.invalidated} 筆改動與目前的正式卡表有衝突。以下是可帶入共用草稿的改動。</p>}
        {fileChanges.length === 0 ? <p>沒有可匯入的改動。</p> :
          <ul>{fileChanges.map((item) => <li key={item.key}><Change item={item} /></li>)}</ul>}
        <button disabled={!ready || fileChanges.length === 0} onClick={() => {
          cloud.importLegacy(draftFile.draft);
          setDraftFile(undefined);
        }}>匯入差異檔到共用草稿</button>
        <button onClick={() => setDraftFile(undefined)}>取消</button>
      </div>}
    </div>}
    {cloud.state && !alreadyImported && legacyChanges.length > 0 && <div>
      <button disabled={!ready} onClick={() => setPreview(!preview)}>{preview ? '收起舊草稿' : '預覽並匯入舊草稿'}</button>
      {preview && <>
        <ul>{legacyChanges.map((item) => <li key={item.key}><Change item={item} /></li>)}</ul>
        <button disabled={!ready} onClick={() => {
          if (cloud.importLegacy(legacy)) markImported();
          setPreview(false);
        }}>匯入 {legacyChanges.length} 筆改動到共用草稿</button>
      </>}
    </div>}
    {cloud.recoverable.length > 0 && <details>
      <summary>找回這個瀏覽器的待同步改動</summary>
      {cloud.recoverable.map(({ key, work }) => <div key={key}>
        <button disabled={!ready} onClick={() => cloud.restoreLocal(key)}>
          載入 {localDraftSummary(work.draft).length} 筆草稿改動
        </button>
      </div>)}
    </details>}
    {cloud.conflict && <div>
      <h2>同步衝突</h2>
      <p>逐項選擇要採用的版本。</p>
      {cloud.conflict.conflicts.map((item) => <fieldset key={item.key}>
        <legend>{label(item.key)}</legend>
        {(['cloud', 'mine'] as const).map((choice) => <label key={choice}>
          <input type="radio" name={item.key} checked={choices[item.key] === choice}
            onChange={() => setChoices({ ...choices, [item.key]: choice })} />
          {choice === 'cloud' ? '共用草稿' : '我的改動'} · {changeDescription(item[choice])}
        </label>)}
      </fieldset>)}
      <button disabled={cloud.conflict.conflicts.some(({ key }) => !choices[key])} onClick={() => {
        if (cloud.resolve(choices)) markImported();
        setChoices({});
      }}>確認並同步</button>
    </div>}
    {[
      { changes: cloud.localReview, local: true },
      { changes: cloud.state?.review ?? [], local: false },
    ].filter(({ changes }) => changes.length > 0).map(({ changes, local }) => <details key={String(local)} open>
      <summary>{local ? '本機改動待確認' : '正式版更新後待確認'}</summary>
      <ul>{changes.map((item) => <li key={item.key}>
        <Change item={item} />，目前正式值為 {changeDescription(item.cloud)}
        {canApply(item) && <button disabled={!local && !ready} onClick={() => local
          ? cloud.localDecision(item.key, 'mine') : void command('/review', { key: item.key, choice: 'mine' })}>重新提案</button>}
        <button disabled={!local && !ready} onClick={() => local
          ? cloud.localDecision(item.key, 'cloud') : void command('/review', { key: item.key, choice: 'cloud' })}>標示已處理</button>
      </li>)}</ul>
    </details>)}
    {showHistory && history && <section aria-label="最近 30 天修改紀錄">
      <h2>最近 30 天修改紀錄</h2>
      {history.entries.length === 0 && <p>目前沒有修改紀錄。</p>}
      {history.entries.map((entry) => <details key={entry.revision}>
        <summary>第 {entry.revision} 版 · {new Date(entry.time).toLocaleString('zh-TW')} · {entry.actor}</summary>
        <ul>{entry.changes.map((item) => <li key={item.key}><Change item={item} /></li>)}</ul>
        {cloud.state?.maintainer && entry.restorable && entry.changes.length > 0 &&
          <button disabled={!ready} onClick={() => {
            if (window.confirm('要復原這筆紀錄的改動嗎？')) void command('/restore', { target: entry.revision });
          }}>復原這筆改動</button>}
      </details>)}
      {history.next && <button onClick={() => void historyPage(history.next!)}>較早紀錄</button>}
      {restore && <div>
        <h3>復原與後續編輯有衝突</h3>
        {restore.conflicts.map((item) => <fieldset key={item.key}>
          <legend>{label(item.key)}</legend>
          {(['cloud', 'mine'] as const).map((choice) => <label key={choice}>
            <input type="radio" name={'restore-' + item.key} checked={restoreChoices[item.key] === choice}
              onChange={() => setRestoreChoices({ ...restoreChoices, [item.key]: choice })} />
            {choice === 'cloud' ? '目前草稿' : '改回原值'} · {changeDescription(item[choice])}
          </label>)}
        </fieldset>)}
        <button disabled={!ready || restore.conflicts.some(({ key }) => !restoreChoices[key])} onClick={() => void command('/restore', {
          target: restore.target, revision: restore.revision, choices: restoreChoices,
        })}>確認復原</button>
        <button onClick={() => setRestore(undefined)}>取消</button>
      </div>}
    </section>}
  </section>;
}
