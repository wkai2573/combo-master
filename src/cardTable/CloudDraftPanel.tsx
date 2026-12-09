import { useEffect, useState } from 'react';
import { cardTable } from '../data/cardTableData';
import { fieldLabels, orderLists, parseDiff, realignDraft, type Draft, type Field, type OrderList } from '../data/cardTableDraft';
import type { Choice, DraftConflict } from '../data/cardTableSync';
import { displayDraftUid, type DraftSummaryItem, type DraftSummaryTab } from './draftSummary';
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

export function CloudDraftPanel({ cloud, changes, onJump }: {
  cloud: Cloud;
  changes: DraftSummaryItem[];
  onJump: (uid: string, tab: DraftSummaryTab) => void;
}) {
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [draftFile, setDraftFile] = useState<{ name: string; draft: Draft; invalidated: number }>();
  const [message, setMessage] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(true);
  useEffect(() => { setChoices({}); }, [cloud.conflict]);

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
      await cloud.command(path, data);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
    finally { setRestoring(false); }
  }

  return <section className="ct-notice ct-cloud" aria-label="共編草稿">
    <div className="ct-actions">
      <strong>共編草稿</strong>
      <span role="status">{cloud.pending ? '等待同步' : cloud.state && !cloud.failure ? '已同步' : '正在連線'}</span>
      <a href={editorLogin}>重新登入</a>
      {!import.meta.env.DEV && <a href={publicCardTable}>返回公開卡表</a>}
    </div>
    {cloud.state && <section className="ct-draft-summary" aria-label="草稿項目摘要">
      <div className="ct-draft-summary-head">
        <h2>草稿項目（{changes.length}）</h2>
        <button type="button" aria-expanded={summaryOpen} onClick={() => setSummaryOpen(!summaryOpen)}>{summaryOpen ? '收起' : '展開'}</button>
      </div>
      {summaryOpen && (changes.length === 0 ? <p>目前沒有修改或新增的項目。</p> : <ul>
        {changes.map((item) => <li key={`${item.action}:${item.uid}`}>
          <span><strong>{displayDraftUid(item.uid)} {item.name}</strong> {item.action === '修改' ? '有做修改' : '新增'}{item.author && <small className="muted"> · {item.author}</small>}</span>
          <button type="button" onClick={() => onJump(item.uid, item.tab)}>轉跳</button>
        </li>)}
      </ul>)}
    </section>}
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
        cloud.resolve(choices);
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
  </section>;
}
