import { readTableCards, readTableCharacters, sortByOrder, type CardTableData, type UidPrefix } from '../data/cardTableData';
import {
  cardUidPrefixes, cardValue, equalValue, isFieldValue, orderOf, previewCard, uniqueRecordId,
  type Addition, type Draft, type Edit, type Field, type OrderList,
} from '../data/cardTableDraft';
import { isExCardId } from '../data/exCards';
import type { Keyword } from '../data/keywords';
import { TUTORIAL_CARDS } from '../data/tutorialCards';
import { TUTORIAL_CHARACTERS } from '../data/tutorialCharacters';
import type { CardData, CharacterData } from '../data/types';

type RecordData = CardData | CharacterData | Keyword;
type Value = Edit['value'];
type RecordList = Exclude<OrderList, 'added'>;
export type DraftSummaryTab = '卡片' | '角色' | '關鍵字' | 'Ex 卡';
export type DraftSummaryItem = { uid: string; name: string; tab: DraftSummaryTab; action: '修改' | '新增'; author?: string };
export type DraftRow<T extends RecordData> = { uid: string; base: T; record: T; added: boolean; edits: Edit[] };
type NewRecord = { tab: '卡片' | 'Ex 卡'; card: CardData } | { tab: '角色'; character: CharacterData }
  | { tab: '關鍵字'; keyword: Keyword };

const listTabs: Record<RecordList, DraftSummaryTab> = { cards: '卡片', exCards: 'Ex 卡', characters: '角色', keywords: '關鍵字' };
const listPrefixes: Record<RecordList, string> = { cards: 'AEB', exCards: 'X', characters: 'C', keywords: 'K' };
const recordId = (record: RecordData) => 'id' in record ? record.id : record.name;
const rowId = ({ base }: DraftRow<RecordData>) => recordId(base);

export function draftField(row: DraftRow<RecordData>, field: Field) {
  const edit = row.edits.find((item) => item.field === field);
  return {
    value: edit ? edit.value : cardValue(row.record, field),
    original: edit?.base,
    base: cardValue(row.base, field),
  };
}

/** 從正式卡表與共編草稿產生同一份可預覽、排序及編輯的資料。 */
export function editCardTableDraft(table: CardTableData, draft: Draft) {
  const editsByUid = new Map<string, Edit[]>();
  for (const edit of draft.edits) {
    const edits = editsByUid.get(edit.uid);
    if (edits) edits.push(edit);
    else editsByUid.set(edit.uid, [edit]);
  }
  const deleted = new Set(draft.deletions.map(({ uid }) => uid));
  const uids = new Map(Object.entries(table.uids).map(([uid, id]) => ['AEB'.includes(uid[0]) ? 'card:' + id : uid[0] + ':' + id, uid]));

  function row<T extends RecordData>(uid: string, base: T, added = false, preview?: (record: T, edits: Edit[]) => T): DraftRow<T> {
    const edits = added ? [] : editsByUid.get(uid) ?? [];
    let record = base;
    if (preview && (added || edits.length)) record = preview(base, edits);
    else if (edits.length) record = { ...base, ...Object.fromEntries(edits.map(({ field, value }) => [field, value])) };
    return { uid, base, record, added, edits };
  }

  function cardRow(uid: string, card: CardData, added = false) {
    return row(uid, card, added, isExCardId(card.id) ? undefined : previewCard);
  }

  const cardRows = readTableCards(table).map((card) => cardRow(uids.get((isExCardId(card.id) ? 'X:' : 'card:') + card.id)!, card));
  const characterRows = readTableCharacters(table).map((character) => row(uids.get('C:' + character.id)!, character));
  const keywordRows = table.keywords.map((keyword) => row(uids.get('K:' + keyword.name)!, keyword));
  for (const addition of draft.additions) {
    if ('card' in addition) cardRows.push(cardRow(addition.uid, addition.card, true));
    else if ('character' in addition) characterRows.push(row(addition.uid, addition.character, true));
    else keywordRows.push(row(addition.uid, addition.keyword, true));
  }

  const byUid = new Map<string, DraftRow<RecordData>>([...cardRows, ...characterRows, ...keywordRows].map((entry) => [entry.uid, entry]));
  const visible = (entry: DraftRow<RecordData>) => entry.added || !deleted.has(entry.uid);
  const order = (list: OrderList) => editsByUid.get(list)?.find((edit) => edit.field === 'order')?.value as string[] | undefined;
  const legacyOrder = order('added');
  const addedIds = new Set(legacyOrder ? orderOf(table, 'added') : []);
  const cardOrder = order('cards') ?? (legacyOrder
    ? [...orderOf(table, 'cards').filter((id) => !addedIds.has(id)), ...legacyOrder] : []);
  const regularCards = cardRows.filter((entry) => visible(entry) && !isExCardId(entry.base.id));
  const visibleExCards = cardRows.filter((entry) => visible(entry) && isExCardId(entry.base.id));
  const cards = sortByOrder(regularCards, cardOrder, rowId);
  const exCards = sortByOrder(visibleExCards, order('exCards') ?? [], rowId);
  const characters = sortByOrder(characterRows.filter(visible), order('characters') ?? [], rowId);
  const keywords = sortByOrder(keywordRows.filter(visible), order('keywords') ?? [], rowId);
  const lists = { cards, exCards, characters, keywords };
  const summary = (Object.keys(lists) as RecordList[]).flatMap((list) => lists[list]
    .filter((entry) => entry.added || entry.edits.some(({ base, value }) => !equalValue(base, value)))
    .map((entry): DraftSummaryItem => ({
      uid: entry.uid, name: entry.record.name, tab: listTabs[list], action: entry.added ? '新增' : '修改',
    })));
  summary.sort((a, b) => Number(a.action === '新增') - Number(b.action === '新增')
    || a.uid.localeCompare(b.uid, 'zh-Hant', { numeric: true }));

  function change(uid: string, field: Field, base: Value, value: Value): Draft {
    const edits = draft.edits.filter((edit) => edit.uid !== uid || edit.field !== field);
    if (!equalValue(base, value)) edits.push({ uid, field, base, value });
    return { ...draft, edits };
  }

  function add(input: NewRecord, name: string, allocateUid: (prefix: UidPrefix) => string) {
    name = name.trim();
    let addition: Addition;
    if ('card' in input) {
      const ex = input.tab === 'Ex 卡';
      const prefix = ex ? 'X' : cardUidPrefixes[input.card.kind];
      if (!isFieldValue('name', name, prefix) || cardRows.some(({ record }) => record.name === name)
        || TUTORIAL_CARDS.some((card) => card.name === name)) {
        return { error: ex ? '請輸入未使用且以 Ex- 開頭的卡名。' : '請輸入有效且未使用的卡名。' };
      }
      const id = uniqueRecordId(name, [...cardRows.map(({ base }) => base.id), ...[...TUTORIAL_CARDS, ...(table.removedCards ?? [])].map((card) => card.id)]);
      addition = { uid: allocateUid(prefix), card: { ...input.card, id, name } };
    } else if ('character' in input) {
      if (!isFieldValue('name', name, 'C') || characterRows.some(({ record }) => record.name === name)
        || TUTORIAL_CHARACTERS.some((character) => character.name === name)) {
        return { error: '請輸入有效且未使用的角色名稱。' };
      }
      const id = uniqueRecordId(name, [
        ...characterRows.map(({ base }) => base.id),
        ...[...TUTORIAL_CHARACTERS, ...(table.removedCharacters ?? [])].map((character) => character.id),
      ]);
      addition = { uid: allocateUid('C'), character: { ...input.character, id, name, pending: true } };
    } else {
      if (!isFieldValue('name', name, 'K') || keywordRows.some(({ base }) => base.name === name)) {
        return { error: '請輸入有效且未使用的關鍵字名稱。' };
      }
      addition = { uid: allocateUid('K'), keyword: { ...input.keyword, name } };
    }
    return { uid: addition.uid, draft: { ...draft, additions: [...draft.additions, addition] } };
  }

  function edit(uid: string, field: Field, value: Value) {
    const entry = byUid.get(uid);
    if (!entry || !visible(entry) || !isFieldValue(field, value, uid[0])) return { draft };
    if (!entry.added) return { draft: change(uid, field, cardValue(entry.base, field), value) };

    const renamed = uid.startsWith('K') && field === 'name' && typeof value === 'string' ? value : undefined;
    if (renamed !== undefined && keywords.some((keyword) => keyword.uid !== uid && keyword.base.name === renamed)) {
      return { error: '此關鍵字名稱已使用。' };
    }
    const additions = draft.additions.map((addition) => {
      if (addition.uid !== uid) return addition;
      if ('card' in addition) return { uid, card: { ...addition.card, [field]: value ?? undefined } };
      if ('character' in addition) return { uid, character: { ...addition.character, [field]: value } };
      return { uid, keyword: { ...addition.keyword, [field]: value } };
    });
    const edits = renamed === undefined ? draft.edits : draft.edits.map((edit) => {
      if (edit.uid !== 'keywords' || edit.field !== 'order' || !Array.isArray(edit.value)) return edit;
      return { ...edit, value: edit.value.map((id) => id === entry.base.name ? renamed : id) };
    });
    return { draft: { ...draft, edits, additions } };
  }

  function remove(uid: string): Draft {
    const entry = byUid.get(uid);
    if (!entry || !visible(entry)) return draft;
    const id = rowId(entry);
    if (!entry.added) return {
      ...draft,
      edits: draft.edits.filter((edit) => edit.uid !== uid),
      deletions: [...draft.deletions, { uid, id }],
    };

    const affectedLists = 'kind' in entry.base ? (isExCardId(id) ? ['exCards'] : ['cards', 'added'])
      : 'hp' in entry.base ? ['characters'] : ['keywords'];
    return {
      ...draft,
      additions: draft.additions.filter((addition) => addition.uid !== uid),
      edits: draft.edits.flatMap((edit) => {
        if (edit.field !== 'order' || !Array.isArray(edit.value) || !affectedLists.includes(edit.uid)) return edit;
        const value = edit.value.filter((key) => key !== id);
        return equalValue(edit.base, value) ? [] : [{ ...edit, value }];
      }),
    };
  }

  function reorder(list: OrderList, orderedUids?: readonly string[]): Draft {
    if (!orderedUids) return change(list, 'order', null, null);
    const entries = orderedUids.map((uid) => byUid.get(uid));
    if (entries.some((entry) => !entry)) return draft;
    return change(list, 'order', orderOf(table, list), entries.map((entry) => rowId(entry!)));
  }

  function move(list: RecordList, fromUid: string, toUid: string): Draft {
    const orderedUids = lists[list].map(({ uid }) => uid);
    const from = orderedUids.indexOf(fromUid);
    const to = orderedUids.indexOf(toUid);
    if (from < 0 || to < 0 || from === to) return draft;
    [orderedUids[from], orderedUids[to]] = [orderedUids[to], orderedUids[from]];
    return reorder(list, orderedUids);
  }

  return {
    ...lists, summary, add, edit, remove, reorder, move,
    hasOrder: (list: OrderList) => order(list) !== undefined,
    composerCards: (exFirst: boolean) => exFirst ? [...visibleExCards, ...regularCards] : [...regularCards, ...visibleExCards],
    hasChanges: draft.edits.length + draft.additions.length + draft.deletions.length > 0,
    pendingDeletions: (list: RecordList) => draft.deletions.filter(({ uid }) => listPrefixes[list].includes(uid[0])),
    restore: (uid: string): Draft => ({ ...draft, deletions: draft.deletions.filter((entry) => entry.uid !== uid) }),
  };
}
