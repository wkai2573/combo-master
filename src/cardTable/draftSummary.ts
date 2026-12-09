import { readTableCards, readTableCharacters, type CardTableData } from '../data/cardTableData';
import { equalValue, type Addition, type Draft } from '../data/cardTableDraft';
import { temporaryNumber } from '../data/cardTableSync';
import { isExCardId } from '../data/exCards';

export type DraftSummaryTab = '卡片' | '角色' | '關鍵字' | 'Ex 卡';
export type DraftSummaryItem = { uid: string; name: string; tab: DraftSummaryTab; action: '修改' | '新增'; author?: string };
export const displayDraftUid = (uid: string) => Number(uid.slice(1)) >= temporaryNumber ? '待領號' : uid;

const tabForAddition = (addition: Addition): DraftSummaryTab => {
  if ('character' in addition) return '角色';
  if ('keyword' in addition) return '關鍵字';
  return isExCardId(addition.card.id) ? 'Ex 卡' : '卡片';
};

/** 依目前草稿整理卡片層級摘要，不保留欄位差異或修改歷程。 */
export function summarizeDraft(table: CardTableData, draft: Draft): DraftSummaryItem[] {
  const deleted = new Set(draft.deletions.map(({ uid }) => uid));
  const editedUids = new Set(draft.edits
    .filter(({ uid, base, value }) => !deleted.has(uid) && !equalValue(base, value) && /^[AEBCKX]\d+$/.test(uid))
    .map(({ uid }) => uid));
  const cards = new Map(readTableCards(table).map((card) => [card.id, card]));
  const characters = new Map(readTableCharacters(table).map((character) => [character.id, character]));
  const keywords = new Map(table.keywords.map((keyword) => [keyword.name, keyword]));
  const modified: DraftSummaryItem[] = [];

  for (const uid of editedUids) {
    const id = table.uids[uid];
    if (!id) continue;
    const fields = draft.edits.filter((edit) => edit.uid === uid && !equalValue(edit.base, edit.value));
    if (uid.startsWith('C')) {
      const record = characters.get(id);
      if (!record) continue;
      const value = { ...record, ...Object.fromEntries(fields.map(({ field, value }) => [field, value])) };
      modified.push({ uid, name: value.name, tab: '角色', action: '修改' });
    } else if (uid.startsWith('K')) {
      const record = keywords.get(id);
      if (!record) continue;
      const value = { ...record, ...Object.fromEntries(fields.map(({ field, value }) => [field, value])) };
      modified.push({ uid, name: value.name, tab: '關鍵字', action: '修改' });
    } else {
      const record = cards.get(id);
      if (!record) continue;
      const value = { ...record, ...Object.fromEntries(fields.map(({ field, value }) => [field, value])) };
      modified.push({ uid, name: value.name, tab: isExCardId(record.id) ? 'Ex 卡' : '卡片', action: '修改' });
    }
  }

  const added = draft.additions.map((addition) => {
    const name = 'card' in addition ? addition.card.name : 'character' in addition ? addition.character.name : addition.keyword.name;
    return { uid: addition.uid, name, tab: tabForAddition(addition), action: '新增' as const };
  });
  const byUid = (a: DraftSummaryItem, b: DraftSummaryItem) => a.uid.localeCompare(b.uid, 'zh-Hant', { numeric: true });
  return [...modified.sort(byUid), ...added.sort(byUid)];
}
