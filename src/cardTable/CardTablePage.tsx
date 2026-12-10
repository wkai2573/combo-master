import { createContext, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { matchesCard, type CardScope } from '../data/cardSearch';
import { cardTable } from '../data/cardTableData';
import {
  addedCharacterFields, blankMoveAdditions, cardFields, cardUidPrefixes, characterFields, classes, emptyDraft, exFields,
  fieldLabels, isFieldValue, keywordFields, kinds, makeDiff, slots,
  type Edit, type Field, type OrderList,
} from '../data/cardTableDraft';
import type { Keyword } from '../data/keywords';
import type { CardData, CardKind, CharacterData } from '../data/types';
import { CardFace, InspectPanel } from '../ui/components/CardFace';
import { KeywordTooltip } from '../ui/components/KeywordText';
import { SortableList } from '../ui/components/SortableList';
import { APP_VERSION } from '../version';
import { CardComposer } from './CardComposer';
import { CloudDraftPanel } from './CloudDraftPanel';
import { draftField, editCardTableDraft, type DraftRow, type DraftSummaryTab } from './draftEditing';
import { displayDraftUid, editorLogin, publicEditorLogin, temporaryUid, useCardCloud } from './useCardCloud';
import { signOut, useEditorSession } from './useEditorSession';

/** 唯讀時，所有欄位與操作都停用；欄位元件從這裡讀取，不必一路傳遞 */
const ReadOnlyContext = createContext(false);
/** 唯讀時不顯示任何草稿（共用草稿尚未發布，也不該外洩給訪客） */
const noDraft = emptyDraft();
const tabs = ['卡片', '角色', '關鍵字', 'Ex 卡'] as const;
const numberFields: Field[] = ['atk', 'def', 'combo', 'expReq', 'duration', 'hp'];
const filterFields: Field[] = ['kind', 'cls', 'traits', 'slot', 'group', 'combo'];
type SheetField = Field | 'uid';
type Value = Edit['value'];
const entryKey = ({ uid, added }: { uid: string; added: boolean }) => (added ? 'draft:' : 'base:') + uid;
const defaultCard = (kind: CardKind, cls: (typeof classes)[number]): CardData => {
  const card: CardData = { id: '', name: '', kind, cls, traits: [], atk: 0, def: 0, combo: kind === 'move' ? 1 : 0, expReq: 0, text: '' };
  if (kind === 'equip') card.slot = '武器';
  if (kind === 'buff') card.duration = 0;
  return card;
};
const blankCharacter: CharacterData = { id: '', name: '', cls: '共用', hp: 0, expReq: 0, text: '', awakenText: '', pending: true };
const blankKeyword: Keyword = { name: '', group: '名詞', desc: '' };
const fieldsForCardKind = (kind: CardKind): readonly Field[] => kind === 'move'
  ? ['traits', 'atk', 'def', 'combo', 'text']
  : kind === 'equip' ? ['traits', 'expReq', 'slot', 'text'] : ['traits', 'expReq', 'duration', 'text'];

const showValue = (value: Value) => Array.isArray(value) ? value.join('、') || '空白' : value === null || value === '' ? '空白' : String(value);
const inputValue = (value: Value) => Array.isArray(value) ? value.join('、') : String(value ?? '');

function fieldLabel(field: Field, prefix: string) {
  if (field === 'name') return prefix === 'C' ? '角色名稱' : prefix === 'K' ? '關鍵字名稱' : '卡片名稱';
  return prefix === 'C' && field === 'expReq' ? '覺醒經驗' : fieldLabels[field];
}

type FieldRows<Row> = { label: string; prefix: string; fields: readonly Field[]; rows: Row[] };

function FilteredRows<Row extends { uid: string }>({ label, prefix, fields, rows, getValue, clearToken = 0, clearOnMount = false, children }: FieldRows<Row> & {
  getValue: (row: Row, field: Field) => Value;
  clearToken?: number;
  clearOnMount?: boolean;
  children: (rows: Row[], state: { filtered: boolean; sorted: boolean }) => ReactNode;
}) {
  const viewKey = `combo-master:card-table-view:${label}`;
  const [savedView] = useState(() => {
    try {
      const saved = localStorage.getItem(viewKey);
      return saved ? JSON.parse(saved) as { filters?: Partial<Record<SheetField, string[]>>; sortField?: SheetField | ''; descending?: boolean } : {};
    } catch { return {}; }
  });
  const [filters, setFilters] = useState<Partial<Record<SheetField, string[]>>>(clearOnMount ? {} : savedView.filters ?? {});
  const [sortField, setSortField] = useState<SheetField | ''>(savedView.sortField ?? '');
  const [descending, setDescending] = useState(savedView.descending ?? false);
  const previousClearToken = useRef(clearToken);
  useEffect(() => {
    if (previousClearToken.current !== clearToken) setFilters({});
    previousClearToken.current = clearToken;
  }, [clearToken]);
  useEffect(() => {
    const view = { filters, sortField, descending };
    try { localStorage.setItem(viewKey, JSON.stringify(view)); } catch { /* 設定只存在記憶體也可繼續使用 */ }
  }, [viewKey, filters, sortField, descending]);
  const availableFilters: SheetField[] = ['uid', ...fields.filter((field) => filterFields.includes(field) || field === 'combo')];
  const availableSorts: SheetField[] = ['uid', ...fields.filter((field) => numberFields.includes(field))];
  const columnLabel = (field: SheetField) => field === 'uid' ? '編號' : fieldLabel(field, prefix);
  const valueOf = (row: Row, field: SheetField) => field === 'uid' ? row.uid : getValue(row, field);
  const filterValues = (row: Row, field: SheetField): string[] => {
    const value = valueOf(row, field);
    if (Array.isArray(value)) return value.length ? value : [''];
    return [value === null ? '' : String(value)];
  };
  const compareLabels = (a: string, b: string) => a.localeCompare(b, 'zh-Hant', { numeric: true });
  const optionsFor = (field: SheetField) =>
    [...new Set([...rows.flatMap((row) => filterValues(row, field)), ...(filters[field] ?? [])])].sort(compareLabels);
  const optionLabel = (field: SheetField, value: string) => {
    if (value === '') return '空白';
    return field === 'kind' ? (kinds[value as CardKind] ?? value) : value;
  };
  const activeFilters = availableFilters.filter((field) => filters[field]?.length);
  const visibleRows = rows.filter((row) => activeFilters.every((field) =>
    filterValues(row, field).some((value) => filters[field]?.includes(value))));
  if (sortField) {
    visibleRows.sort((a, b) => {
      const left = valueOf(a, sortField);
      const right = valueOf(b, sortField);
      if (left === null || right === null) return Number(left === null) - Number(right === null);
      const difference = typeof left === 'number' && typeof right === 'number'
        ? left - right : compareLabels(String(left), String(right));
      return descending ? -difference : difference;
    });
  }

  return (
    <>
      <div className="ct-filters ct-field-filters" role="group" aria-label={`${label}篩選與排序`}>
        {availableFilters.map((field) => {
          const selected = filters[field] ?? [];
          return <details key={field}>
            <summary>{columnLabel(field)}{selected.length ? `（${selected.length}）` : ''}</summary>
            <div className="ct-filter-options" role="group" aria-label={`${columnLabel(field)}篩選`}>
              {selected.length > 0 && <button type="button"
                onClick={() => setFilters((current) => ({ ...current, [field]: [] }))}>清除此欄</button>}
              {optionsFor(field).map((value) => <label key={value}>
                <input type="checkbox" checked={selected.includes(value)} onChange={(event) => {
                  const checked = event.target.checked;
                  setFilters((current) => {
                    const previous = current[field] ?? [];
                    return { ...current, [field]: checked ? [...previous, value] : previous.filter((item) => item !== value) };
                  });
                }} /> {optionLabel(field, value)}
              </label>)}
            </div>
          </details>;
        })}
        <label>排序 <select aria-label="排序" value={sortField} onChange={(event) => setSortField(event.target.value as SheetField | '')}>
          <option value="">卡表順序</option>
          {availableSorts.map((field) => <option key={field} value={field}>{columnLabel(field)}</option>)}
        </select></label>
        <select aria-label="排序方向" value={descending ? 'desc' : 'asc'} disabled={!sortField}
          onChange={(event) => setDescending(event.target.value === 'desc')}>
          <option value="asc">小到大</option><option value="desc">大到小</option>
        </select>
        {activeFilters.length > 0 && <button type="button" onClick={() => setFilters({})}>清除篩選</button>}
        <span role="status">{visibleRows.length} 筆</span>
      </div>
      {children(visibleRows, { filtered: activeFilters.length > 0, sorted: Boolean(sortField) })}
    </>
  );
}

function FieldTable<Row>({ label, prefix, fields, rows, actions = true, children }: FieldRows<Row> & {
  actions?: boolean;
  children: (row: Row, index: number) => ReactNode;
}) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const [canScroll, setCanScroll] = useState(false);

  useEffect(() => {
    const sheet = sheetRef.current;
    const table = tableRef.current;
    if (!sheet || !table) return;
    const update = () => setCanScroll(sheet.scrollWidth > sheet.clientWidth);
    const observer = new ResizeObserver(update);
    observer.observe(sheet);
    observer.observe(table);
    update();
    return () => observer.disconnect();
  }, []);

  function scrollColumns(direction: number) {
    const sheet = sheetRef.current;
    if (sheet) sheet.scrollBy({ left: direction * sheet.clientWidth * 0.7 });
  }

  return (
    <>
      {canScroll && (
        <div className="ct-sheet-scroll" role="group" aria-label={`${label}橫向捲動`}>
          <button type="button" onClick={() => scrollColumns(-1)}>← 向左捲動</button>
          <button type="button" onClick={() => scrollColumns(1)}>向右捲動 →</button>
        </div>
      )}
      <div ref={sheetRef} className="ct-sheet" tabIndex={0} role="region" aria-label={label}>
        <table ref={tableRef} aria-label={label}>
          <thead><tr>
            <th scope="col">編號</th>
            {fields.map((field) => <th scope="col" key={field} data-field={field}>{fieldLabel(field, prefix)}</th>)}
            {actions && <th scope="col">操作</th>}
          </tr></thead>
          <tbody>
            {rows.map(children)}
            {rows.length === 0 && <tr><td colSpan={fields.length + (actions ? 2 : 1)}>找不到符合條件的資料。</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CardField({ field, value, original, author, reset, onChange, prefix, compact = false }: {
  field: Field; value: Value; original?: Value; author?: string; reset?: () => void; onChange: (value: Value) => void; prefix: string;
  compact?: boolean;
}) {
  const readOnly = useContext(ReadOnlyContext);
  const [input, setInput] = useState<string>();
  const options = field === 'kind' ? Object.entries(kinds)
    : field === 'cls' ? classes.map((cls) => [cls, cls])
    : field === 'slot' ? [['', '未指定'], ...slots.map((slot) => [slot, slot])] : null;
  return (
    <div className="ct-field" data-nodrag>
      <label className={original === undefined ? undefined : 'ct-edited'}>
        <span className={compact ? 'ct-cell-label' : undefined}>{fieldLabel(field, prefix)}</span>
        {options ? (
          <select value={String(value ?? '')} disabled={readOnly} onChange={(e) => onChange(e.target.value || null)}>
            {options.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        ) : field === 'text' || field === 'desc' || field === 'awakenText' ? (
          <textarea maxLength={10000} rows={compact ? 1 : 4} value={String(value)} readOnly={readOnly} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <input
            type={numberFields.includes(field) ? 'number' : 'text'}
            min={field === 'combo' ? 1 : 0}
            max={field === 'combo' ? 9 : 99}
            value={input ?? inputValue(value)}
            readOnly={readOnly}
            onChange={(e) => {
              setInput(e.target.value);
              const raw = e.target.value.trim();
              const next = field === 'traits' ? raw.split(/[、，,]/).map((trait) => trait.trim()).filter(Boolean)
                : numberFields.includes(field) ? raw === '' ? null : Number(raw) : raw;
              if (isFieldValue(field, next, prefix) && !(field === 'combo' && next === 0)) onChange(next);
            }}
            onBlur={() => setInput(undefined)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          />
        )}
      </label>
      {original !== undefined && !readOnly && <div className="ct-original">原值 {showValue(original)}{author && <small className="ct-author"> · {author}</small>} <button type="button" onClick={reset}>清除此欄</button></div>}
    </div>
  );
}

export function CardTablePage() {
  const session = useEditorSession();
  // 能不能編輯完全由伺服器回報的登入狀態決定。確認中、未登入、沒有編輯權都是唯讀
  const editable = session.canEdit;
  const readOnly = !editable;
  const loginLink = session.status === 'ready' ? editorLogin : publicEditorLogin;
  const cloud = useCardCloud(editable);
  const [tab, setTab] = useState<(typeof tabs)[number]>('卡片');
  const [composing, setComposing] = useState(false);
  const [selection, setSelection] = useState<string>();
  const [cardTextView, setCardTextView] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<CardKind>('move');
  const [newCardClass, setNewCardClass] = useState<(typeof classes)[number]>('共用');
  const [exKind, setExKind] = useState<CardKind>('move');
  const [newCard, setNewCard] = useState<CardData>(() => defaultCard('move', '共用'));
  const [newExCard, setNewExCard] = useState<CardData>(() => defaultCard('move', '共用'));
  const [newCharacter, setNewCharacter] = useState<CharacterData>(blankCharacter);
  const [newKeyword, setNewKeyword] = useState<Keyword>(blankKeyword);
  const [filterKind, setFilterKind] = useState<'all' | CardKind>('all');
  const [exFilterKind, setExFilterKind] = useState<'all' | CardKind>('all');
  const [combo, setCombo] = useState(0);
  const [scope, setScope] = useState<CardScope>('all');
  const [query, setQuery] = useState('');
  const [exFilters, setExFilters] = useState({ combo: 0, attack: '', defense: '', expReq: '', slot: '', duration: '', traits: '', query: '' });
  const [exView, setExView] = useState(false);
  const [message, setMessage] = useState('');
  const [cloudMessage, setCloudMessage] = useState('');
  const [clearFiltersToken, setClearFiltersToken] = useState(0);
  const [jumpRequest, setJumpRequest] = useState<{ uid: string; tab: DraftSummaryTab; token: number }>();
  const [jumpHighlight, setJumpHighlight] = useState<string>();
  const jumpCounter = useRef(0);
  const [exportTried, setExportTried] = useState(false);
  const draft = editable ? cloud.draft : noDraft;
  const editor = useMemo(() => editCardTableDraft(cardTable, draft), [draft]);
  const authors = (editable ? cloud.state?.authors : undefined) ?? {};
  const draftSummary = editor.summary.map((item) => ({ ...item, author: authors[item.uid] }));
  const authorTag = (uid: string) => authors[uid] ? <small className="ct-author">{authors[uid]}</small> : null;
  useEffect(() => {
    if (!jumpRequest || jumpRequest.tab !== tab) return;
    let timer = 0;
    const frame = window.requestAnimationFrame(() => {
      const target = [...document.querySelectorAll<HTMLElement>('[data-record-uid]')]
        .find((element) => element.dataset.recordUid === jumpRequest.uid && !element.closest('.ct-cloud'));
      if (!target) return;
      target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      setJumpHighlight(jumpRequest.uid);
      timer = window.setTimeout(() => {
        setJumpHighlight((current) => current === jumpRequest.uid ? undefined : current);
        setJumpRequest((current) => current?.token === jumpRequest.token ? undefined : current);
      }, 1800);
    });
    return () => { window.cancelAnimationFrame(frame); window.clearTimeout(timer); };
  }, [jumpRequest, tab, clearFiltersToken]);

  function jumpToRecord(uid: string, destination: DraftSummaryTab) {
    setComposing(false);
    setSelection(undefined);
    setTab(destination);
    setName('');
    setMessage('');
    setFilterKind('all');
    setExFilterKind('all');
    setCombo(0);
    setScope('all');
    setQuery('');
    setExFilters({ combo: 0, attack: '', defense: '', expReq: '', slot: '', duration: '', traits: '', query: '' });
    setClearFiltersToken((current) => current + 1);
    setJumpRequest({ uid, tab: destination, token: ++jumpCounter.current });
  }
  useEffect(() => {
    setSelection((previous) => {
      if (!previous?.startsWith('draft:')) return previous;
      const assigned = cloud.assigned[previous.slice(6)];
      return assigned ? 'draft:' + assigned : previous;
    });
  }, [cloud.assigned]);

  const isEx = tab === 'Ex 卡';
  const isCharacter = tab === '角色';
  const cardList = isEx ? 'exCards' : 'cards';
  const sortableCards = editor[cardList];
  const selected = sortableCards.find((entry) => entryKey(entry) === selection);

  function orderControls(list: OrderList) {
    return editor.hasOrder(list) && <p className="ct-original ct-changed">
      <button onClick={() => cloud.update(editor.reorder(list))}>清除排序</button>
    </p>;
  }

  function rowOrderControls(list: Exclude<OrderList, 'added'>, rows: { uid: string }[], index: number, sorted: boolean) {
    const { uid } = rows[index];
    return ([-1, 1] as const).map((step) => {
      const destination = rows[index + step];
      return <button key={step} type="button" disabled={sorted || !destination}
        title={sorted ? '切回卡表順序即可上移或下移' : undefined}
        aria-label={`${uid} ${step < 0 ? '上移' : '下移'}`}
        onClick={() => cloud.update(editor.move(list, uid, destination.uid))}>{step < 0 ? '↑' : '↓'}</button>;
    });
  }

  function addRecord(event: FormEvent) {
    event.preventDefault();
    const input = tab === '角色' ? { tab, character: newCharacter } as const
      : tab === '關鍵字' ? { tab, keyword: newKeyword } as const
      : { tab, card: isEx ? newExCard : newCard };
    const result = editor.add(input, name, temporaryUid);
    if (!result.draft) {
      setMessage(result.error);
      return;
    }
    cloud.update(result.draft);
    if (isCharacter) setNewCharacter(blankCharacter);
    else if (tab === '關鍵字') setNewKeyword(blankKeyword);
    else if (isEx) setNewExCard(defaultCard(exKind, '共用'));
    else setNewCard(defaultCard(kind, newCardClass));
    setName('');
    setMessage('');
    setSelection('draft:' + result.uid);
  }

  function deleteRow(uid: string) {
    cloud.update(editor.remove(uid));
    setSelection(undefined);
  }

  const blankMoves = exportTried ? blankMoveAdditions(makeDiff(cardTable, draft, APP_VERSION).additions) : [];
  async function exportDraft() {
    const diff = makeDiff(cardTable, draft, APP_VERSION);
    if (blankMoveAdditions(diff.additions).length) {
      setExportTried(true);
      return;
    }
    setExportTried(false);
    let contents: unknown;
    try { contents = await cloud.command('/export'); setCloudMessage(''); }
    catch (error) { setCloudMessage(error instanceof Error ? error.message : String(error)); return; }
    const url = URL.createObjectURL(new Blob([JSON.stringify(contents, null, 2) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'combo-master-card-table.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const search = (isEx ? exFilters.query : query).trim();
  const showExMoveFields = exFilterKind === 'all' || exFilterKind === 'move';
  const showExEquipFields = exFilterKind === 'all' || exFilterKind === 'equip';
  const showExBuffFields = exFilterKind === 'all' || exFilterKind === 'buff';
  const filtering = Boolean(search) || (isEx
    ? exFilterKind !== 'all' || showExMoveFields && (exFilters.combo !== 0 || exFilters.attack !== '' || exFilters.defense !== '')
      || showExEquipFields && (exFilters.expReq !== '' || exFilters.slot !== '')
      || showExBuffFields && exFilters.duration !== '' || exFilters.traits !== ''
    : filterKind !== 'all' || combo !== 0 || scope !== 'all');
  const matchingCards = filtering ? sortableCards.filter(({ record: card }) => {
    if (!matchesCard(card, isEx ? exFilterKind : filterKind, isEx ? showExMoveFields ? exFilters.combo : 0 : combo, isEx ? 'all' : scope, search)) return false;
    if (!isEx) return true;
    return (!showExMoveFields || exFilters.attack === '' || card.kind === 'move' && String(card.atk) === exFilters.attack)
      && (!showExMoveFields || exFilters.defense === '' || card.kind === 'move' && String(card.def) === exFilters.defense)
      && (!showExEquipFields || exFilters.expReq === '' || card.kind === 'equip' && String(card.expReq) === exFilters.expReq)
      && (!showExEquipFields || exFilters.slot === '' || card.kind === 'equip' && card.slot === exFilters.slot)
      && (!showExBuffFields || exFilters.duration === '' || card.kind === 'buff' && String(card.duration ?? '') === exFilters.duration)
      && (exFilters.traits === '' || card.traits.includes(exFilters.traits));
  }) : sortableCards;
  const renderCard = (entry: DraftRow<CardData>) => (
    <div key={entryKey(entry)} data-record-uid={entry.uid}
      className={`${entry.edits.length || entry.added ? 'ct-changed ' : ''}${jumpHighlight === entry.uid ? 'ct-jump-target' : ''}`}>
      <CardFace id={entry.record.id} card={entry.record} showExStats={isEx} selected={selection === entryKey(entry)} onClick={() => setSelection(entryKey(entry))} />
      <button data-nodrag className="ct-open" onClick={() => setSelection(entryKey(entry))} aria-label={`${displayDraftUid(entry.uid)} ${entry.record.name} 詳細資料`}>{displayDraftUid(entry.uid)}{entry.added ? ' · 新增草稿' : ''}</button>
    </div>
  );
  const cardPrefix = isEx ? 'X' : 'A';
  const sheetCardFields: readonly Field[] = isEx ? ['kind', 'name', 'traits', 'atk', 'def', 'combo', 'expReq', 'slot', 'duration', 'text']
    : ['kind', 'name', 'cls', 'traits', 'atk', 'def', 'combo', 'expReq', 'slot', 'duration', 'text'];
  const cardFieldVisible = (entry: DraftRow<CardData>, field: Field) => {
    if (isEx) {
      if (['atk', 'def', 'combo'].includes(field)) return entry.record.kind === 'move';
      if (field === 'expReq' || field === 'slot') return entry.record.kind === 'equip';
      if (field === 'duration') return entry.record.kind === 'buff';
    }
    if (entry.edits.some((edit) => edit.field === field)) return true;
    if (['atk', 'def', 'combo'].includes(field)) return entry.record.kind === 'move';
    if (field === 'slot') return entry.record.kind === 'equip';
    if (field === 'duration') return entry.record.kind === 'buff';
    return true;
  };

  function renderRecordField(entry: DraftRow<CardData | CharacterData | Keyword>, field: Field, compact = false) {
    const { uid } = entry;
    const { value, original, base } = draftField(entry, field);
    function onChange(next: Value) {
      const result = editor.edit(uid, field, next);
      if (result.error) {
        setMessage(result.error);
        return;
      }
      if (entry.added && uid.startsWith('K')) setMessage('');
      if (result.draft && result.draft !== draft) cloud.update(result.draft);
    }
    return <CardField key={field} prefix={uid[0]} field={field} value={value} original={original}
      author={authors[uid]} reset={() => onChange(base)} onChange={onChange} compact={compact} />;
  }

  const { characters, keywords } = editor;
  const pendingDeletions = editor.pendingDeletions(isCharacter ? 'characters' : tab === '關鍵字' ? 'keywords' : cardList);
  const composerRows = composing ? editor.composerCards(isEx) : [];
  const composerCards = composerRows.map(({ uid, record }) => ({ uid, card: record }));
  return (
    <ReadOnlyContext.Provider value={readOnly}>
    <main className="ct">
      <header className="ct-header">
        <h1>連擊大師卡表</h1>
        <span className="muted">基準 v{APP_VERSION}</span>
        <div className="ct-actions">
          {session.status === 'ready' && session.login && <>
            <span role="status">{session.login}{session.maintainer ? '（維護者）' : session.canEdit ? '' : '（唯讀）'}</span>
            <button type="button" onClick={async () => { if (!await signOut()) window.alert('登出失敗，請稍後再試。'); }}>登出</button>
          </>}
          {session.status !== 'loading' && !session.login && loginLink && <a href={loginLink}>登入共編</a>}
          {editable && <button disabled={!editor.hasChanges || cloud.pending} onClick={() => void exportDraft()}>匯出差異檔</button>}
          {editable && cloud.state?.maintainer && (editor.hasChanges || !!cloud.state.review.length) &&
            <button disabled={cloud.pending} onClick={async () => {
              if (!window.confirm('要清空所有編輯者共用的草稿嗎？')) return;
              try { await cloud.command('/clear'); setCloudMessage(''); }
              catch (error) { setCloudMessage(error instanceof Error ? error.message : String(error)); }
            }}>清空共用草稿</button>}
        </div>
      </header>
      {session.status !== 'loading' && !session.canEdit && <p className="ct-notice" role="status">
        {session.lostEdit ? '編輯權已失效或登入已過期，目前只能瀏覽。尚未同步的改動仍保留在這個瀏覽器，重新登入取得編輯權後，可從「找回這個瀏覽器的待同步改動」載入。'
          : session.login ? `${session.login} 不是這個倉庫的共同編輯者，目前只能瀏覽卡表。` : '目前只能瀏覽卡表。登入共編後即可編輯。'}
      </p>}
      {editable && <CloudDraftPanel cloud={cloud} changes={draftSummary} onJump={jumpToRecord} />}
      {editable && cloudMessage && <p role="alert">{cloudMessage}</p>}
      {blankMoves.length > 0 && (
        <section className="ct-notice" role="alert" aria-label="無法匯出">
          <strong>{blankMoves.length} 張新增招式缺少特徵與效果文字，補上其中之一才能匯出差異檔（否則無法與基準白板卡區分）</strong>
          <ul>{blankMoves.map(({ uid, card }) => (
            <li key={uid}>{uid} {card.name}{' '}
              <button onClick={() => { setTab('卡片'); setName(''); setMessage(''); setSelection('draft:' + uid); }}>前往補上</button>
            </li>
          ))}</ul>
        </section>
      )}
      {(!editable || cloud.state) && <><nav className="ct-tabs" aria-label="卡表分頁">
        {tabs.map((item) => <button key={item} aria-pressed={!composing && tab === item}
          onClick={() => { setComposing(false); setTab(item); setSelection(undefined); setName(''); setMessage(''); }}>{item}</button>)}
        <button type="button" aria-pressed={composing} onClick={() => setComposing(true)}>卡面合成</button>
      </nav>
      {composing ? <CardComposer cards={composerCards} initialUid={selected?.uid} renderField={(uid, field) => {
        const entry = composerRows.find((entry) => entry.uid === uid);
        return entry && renderRecordField(entry, field);
      }} /> : <>
      {!readOnly && <form className="ct-new" onSubmit={addRecord}>
        <label>{isCharacter ? '新角色名稱' : tab === '關鍵字' ? '新關鍵字名稱' : '新卡名稱'} <input required maxLength={100} placeholder={isEx ? 'Ex-' : undefined} value={name} onChange={(e) => setName(e.target.value)} /></label>
        {(tab === '卡片' || isEx) && <label>類型 <select value={isEx ? exKind : kind} onChange={(e) => isEx
          ? (setExKind(e.target.value as CardKind), setNewExCard(defaultCard(e.target.value as CardKind, '共用')))
          : (setKind(e.target.value as CardKind), setNewCard(defaultCard(e.target.value as CardKind, newCardClass)))}>
          {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>}
        {tab === '卡片' && <label>職業 <select aria-label="新卡職業" value={newCardClass}
          onChange={(e) => { const cls = e.target.value as (typeof classes)[number]; setNewCardClass(cls); setNewCard((card) => ({ ...card, cls })); }}>
          {classes.map((cls) => <option key={cls} value={cls}>{cls}</option>)}
        </select></label>}
        <button>新增{tab}</button>
        {message && <span role="alert">{message}</span>}
        <div className="ct-new-fields" aria-label="新增項目欄位">
          {(tab === '卡片' || isEx) && fieldsForCardKind(isEx ? exKind : kind).map((field) =>
            <CardField key={field} prefix={isEx ? 'X' : cardUidPrefixes[kind]}
              field={field} value={((isEx ? newExCard : newCard) as unknown as Record<Field, Value>)[field]}
              onChange={(value) => (isEx ? setNewExCard : setNewCard)((card) => ({ ...card, [field]: value ?? undefined }))} />)}
          {isCharacter && addedCharacterFields.filter((field) => field !== 'name').map((field) =>
            <CardField key={field} prefix="C" field={field} value={(newCharacter as unknown as Record<Field, Value>)[field]}
              onChange={(value) => setNewCharacter((character) => ({ ...character, [field]: value ?? undefined }))} />)}
          {tab === '關鍵字' && keywordFields.filter((field) => field !== 'name').map((field) =>
            <CardField key={field} prefix="K" field={field} value={(newKeyword as unknown as Record<Field, Value>)[field]}
              onChange={(value) => setNewKeyword((keyword) => ({ ...keyword, [field]: value ?? undefined }))} />)}
        </div>
      </form>}
      {!readOnly && <hr className="ct-section-divider" />}
      {pendingDeletions.length > 0 && (
        <ul className="ct-deletions">{pendingDeletions.map(({ uid, id }) => (
          <li key={uid}>待刪除 {uid} {id} <button onClick={() => cloud.update(editor.restore(uid))}>撤銷刪除</button></li>
        ))}</ul>
      )}
      {(tab === '卡片' || tab === 'Ex 卡') && (
        <>
        <div className="ct-filters" role="group" aria-label={`${tab}篩選`}>
          {isEx ? <>
            <select aria-label="Ex 卡類型篩選" value={exFilterKind} onChange={(e) => setExFilterKind(e.target.value as 'all' | CardKind)}>
              <option value="all">全部類型</option>
              {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            {showExMoveFields && <>
            <select aria-label="Ex 卡連擊值" value={exFilters.combo} onChange={(e) => setExFilters({ ...exFilters, combo: Number(e.target.value) })}>
              <option value={0}>全部連擊值</option>
              {Array.from({ length: 9 }, (_, i) => <option key={i + 1} value={i + 1}>連擊值 {i + 1}</option>)}
            </select>
            <select aria-label="Ex 卡攻擊力" value={exFilters.attack} onChange={(e) => setExFilters({ ...exFilters, attack: e.target.value })}>
              <option value="">全部攻擊力</option>
              {[...new Set(sortableCards.filter(({ record: card }) => card.kind === 'move').map(({ record: card }) => card.atk))].sort((a, b) => a - b).map((value) => <option key={value} value={value}>攻擊力 {value}</option>)}
            </select>
            <select aria-label="Ex 卡防禦力" value={exFilters.defense} onChange={(e) => setExFilters({ ...exFilters, defense: e.target.value })}>
              <option value="">全部防禦力</option>
              {[...new Set(sortableCards.filter(({ record: card }) => card.kind === 'move').map(({ record: card }) => card.def))].sort((a, b) => a - b).map((value) => <option key={value} value={value}>防禦力 {value}</option>)}
            </select>
            </>}
            {showExEquipFields && <>
            <select aria-label="Ex 卡經驗需求" value={exFilters.expReq} onChange={(e) => setExFilters({ ...exFilters, expReq: e.target.value })}>
              <option value="">全部經驗需求</option>
              {[...new Set(sortableCards.filter(({ record: card }) => card.kind === 'equip').map(({ record: card }) => card.expReq))].sort((a, b) => a - b).map((value) => <option key={value} value={value}>經驗需求 {value}</option>)}
            </select>
            <select aria-label="Ex 卡部位" value={exFilters.slot} onChange={(e) => setExFilters({ ...exFilters, slot: e.target.value })}>
              <option value="">全部部位</option>
              {[...new Set(sortableCards.filter(({ record: card }) => card.kind === 'equip').map(({ record: card }) => card.slot).filter((slot): slot is NonNullable<CardData['slot']> => Boolean(slot)))].sort((a, b) => a.localeCompare(b, 'zh-Hant')).map((slot) => <option key={slot} value={slot}>{slot}</option>)}
            </select>
            </>}
            {showExBuffFields && <select aria-label="Ex 卡持續回合" value={exFilters.duration} onChange={(e) => setExFilters({ ...exFilters, duration: e.target.value })}>
              <option value="">全部持續回合</option>
              {[...new Set(sortableCards.filter(({ record: card }) => card.kind === 'buff' && card.duration !== undefined).map(({ record: card }) => card.duration!))].sort((a, b) => a - b).map((value) => <option key={value} value={value}>持續回合 {value}</option>)}
            </select>}
            <select aria-label="Ex 卡特徵" value={exFilters.traits} onChange={(e) => setExFilters({ ...exFilters, traits: e.target.value })}>
              <option value="">全部特徵</option>
              {[...new Set(sortableCards.flatMap(({ record: card }) => card.traits))].sort((a, b) => a.localeCompare(b, 'zh-Hant')).map((trait) => <option key={trait} value={trait}>{trait}</option>)}
            </select>
          </> : <>
            <select aria-label="卡片類型" value={filterKind} onChange={(e) => setFilterKind(e.target.value as 'all' | CardKind)}>
              <option value="all">全部類型</option>
              {Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <select aria-label="連擊值" value={combo} onChange={(e) => setCombo(Number(e.target.value))}>
              <option value={0}>全部連擊值</option>
              {Array.from({ length: 9 }, (_, i) => <option key={i + 1} value={i + 1}>連擊值 {i + 1}</option>)}
            </select>
            <select aria-label="專用或共用" value={scope} onChange={(e) => setScope(e.target.value as CardScope)}>
              <option value="all">專用＋共用</option>
              <option value="class">只看專用</option>
              <option value="common">只看共用</option>
            </select>
          </>}
          <input type="search" aria-label="搜尋名稱、效果或特徵" placeholder="搜尋名稱／效果／特徵"
            value={isEx ? exFilters.query : query} onChange={(e) => isEx
              ? setExFilters({ ...exFilters, query: e.target.value }) : setQuery(e.target.value)} />
          <div className="ct-view" role="group" aria-label={`${tab}顯示方式`}>
            <button type="button" aria-pressed={!(isEx ? exView : cardTextView)} onClick={() => isEx ? setExView(false) : setCardTextView(false)}>卡面</button>
            <button type="button" aria-pressed={isEx ? exView : cardTextView} onClick={() => isEx ? setExView(true) : setCardTextView(true)}>表格</button>
          </div>
        </div>
        {orderControls(cardList)}
        {!isEx && orderControls('added')}
        <FilteredRows key={tab} label={tab} prefix={cardPrefix} fields={sheetCardFields} clearToken={clearFiltersToken}
          clearOnMount={jumpRequest?.tab === tab}
          rows={matchingCards} getValue={(entry, field) => cardFieldVisible(entry, field)
            ? draftField(entry, field).value : null}>
          {(rows, { filtered, sorted }) => (isEx ? exView : cardTextView) ? (
            <FieldTable label={`${tab}表格`} prefix={cardPrefix} fields={sheetCardFields} rows={rows} actions={!readOnly}>
              {(entry, index) => (
                <tr key={entryKey(entry)} data-record-uid={entry.uid}
                  className={`${entry.added || selection === entryKey(entry) ? 'ct-sheet-marked ' : ''}${jumpHighlight === entry.uid ? 'ct-jump-target' : ''}`}>
                  <th scope="row">{displayDraftUid(entry.uid)}{entry.added && <small>草稿</small>}{authorTag(entry.uid)}</th>
                  {sheetCardFields.map((field) => <td key={field}>
                    {cardFieldVisible(entry, field) ? renderRecordField(entry, field, true) : '—'}
                  </td>)}
                  {!readOnly && <td className="ct-row-actions">
                    {rowOrderControls(cardList, rows, index, sorted)}
                    <button type="button" aria-label={`刪除 ${entry.uid}`}
                      onClick={() => deleteRow(entry.uid)}>刪除</button>
                  </td>}
                </tr>
              )}
            </FieldTable>
          ) : <div className={selected ? 'ct-layout ct-with-detail' : 'ct-layout'}>
            <div>
              {rows.length === 0 ? <p>找不到符合條件的卡片。</p> : filtering || filtered || sorted || readOnly
                ? <div className="ct-grid">{rows.map(renderCard)}</div>
                : <SortableList className="ct-grid ct-sortable" items={rows} getKey={(entry) => entry.uid} renderItem={renderCard}
                  onReorder={(order) => cloud.update(editor.reorder(cardList, order))} />}
            </div>
            {selected && (
              <section className="ct-detail" aria-label={`${selected.uid} 詳細資料`} key={entryKey(selected)}>
                <div className="ct-detail-actions">
                  <strong>{selected.uid}</strong>
                  {!readOnly && <button onClick={() => deleteRow(selected.uid)}>刪除卡片</button>}
                  <button onClick={() => setSelection(undefined)}>關閉詳細資料</button>
                </div>
                <InspectPanel id={selected.record.id} card={selected.record} />
                {(isEx ? exFields : cardFields).filter((field) => cardFieldVisible(selected, field))
                  .map((field) => renderRecordField(selected, field))}
              </section>
            )}
          </div>}
        </FilteredRows>
        </>
      )}
      {isCharacter && <>
        {orderControls('characters')}
        <FilteredRows label="角色表格" prefix="C" fields={addedCharacterFields} clearToken={clearFiltersToken}
          clearOnMount={jumpRequest?.tab === '角色'}
          rows={characters} getValue={(entry, field) => draftField(entry, field).value}>
          {(rows, { sorted }) => <FieldTable label="角色表格" prefix="C" fields={addedCharacterFields} rows={rows} actions={!readOnly}>
            {(entry, index) => {
              const { uid, added } = entry;
              return (
                <tr key={entryKey(entry)} data-record-uid={uid}
                  className={`${added ? 'ct-sheet-marked ' : ''}${jumpHighlight === uid ? 'ct-jump-target' : ''}`}>
                  <th scope="row">{displayDraftUid(uid)}{added && <small>草稿</small>}{authorTag(uid)}</th>
                  {characterFields.map((field) => <td key={field}>
                    {renderRecordField(entry, field, true)}
                    {field === 'cls' && entry.edits.some((edit) => edit.field === 'cls')
                      && <small role="status">更改職業會改變可使用的專用卡。</small>}
                  </td>)}
                  {(['text', 'awakenText'] as const).map((field) => <td key={field} className="ct-sheet-copy">
                    {renderRecordField(entry, field, true)}
                  </td>)}
                  {!readOnly && <td className="ct-row-actions">
                    {rowOrderControls('characters', rows, index, sorted)}
                    <button type="button" aria-label={`刪除 ${uid}`}
                      onClick={() => deleteRow(uid)}>刪除</button>
                  </td>}
                </tr>
              );
            }}
          </FieldTable>}
        </FilteredRows>
      </>}
      {tab === '關鍵字' && <>
        {orderControls('keywords')}
        <FilteredRows label="關鍵字表格" prefix="K" fields={keywordFields} clearToken={clearFiltersToken}
          clearOnMount={jumpRequest?.tab === '關鍵字'}
          rows={keywords} getValue={(entry, field) => draftField(entry, field).value}>
          {(rows, { sorted }) => <FieldTable label="關鍵字表格" prefix="K" fields={keywordFields} rows={rows} actions={!readOnly}>
            {(entry, index) => {
              const { uid, added } = entry;
              return <tr key={entryKey(entry)} data-record-uid={uid}
                className={`${added ? 'ct-sheet-marked ' : ''}${jumpHighlight === uid ? 'ct-jump-target' : ''}`}>
                <th scope="row">{displayDraftUid(uid)}{added && <small>草稿</small>}{authorTag(uid)}</th>
                {keywordFields.map((field) => <td key={field}>{renderRecordField(entry, field, true)}</td>)}
                {!readOnly && <td className="ct-row-actions">
                  {rowOrderControls('keywords', rows, index, sorted)}
                  <button type="button" aria-label={`刪除 ${uid}`}
                    onClick={() => deleteRow(uid)}>刪除</button>
                </td>}
              </tr>;
            }}
          </FieldTable>}
        </FilteredRows>
      </>}
      </>}
      <KeywordTooltip />
      </>}
    </main>
    </ReadOnlyContext.Provider>
  );
}
