import { describe, expect, it } from 'vitest';
import { cardTable } from '../src/data/cardTableData';
import { applyDiff, emptyDraft, makeDiff, nextUid, orderOf } from '../src/data/cardTableDraft';
import { temporaryNumber } from '../src/data/cardTableSync';
import type { CardData } from '../src/data/types';
import { draftField, editCardTableDraft } from '../src/cardTable/draftEditing';

describe('共編草稿摘要', () => {
  it('同一張卡的多個欄位只列一筆，並使用草稿卡名', () => {
    const draft = { ...emptyDraft(), edits: [
      { uid: 'A12', field: 'name' as const, base: '舊名', value: '新名' },
      { uid: 'A12', field: 'atk' as const, base: 2, value: 3 },
    ] };

    expect(editCardTableDraft(cardTable, draft).summary).toEqual([
      { uid: 'A12', name: '新名', tab: '卡片', action: '修改' },
    ]);
  });

  it('改回原值或刪除中的卡片不列為修改', () => {
    const draft = {
      ...emptyDraft(),
      edits: [
        { uid: 'A12', field: 'atk' as const, base: 2, value: 2 },
        { uid: 'A13', field: 'atk' as const, base: 2, value: 3 },
      ],
      deletions: [{ uid: 'A13', id: cardTable.uids.A13 }],
    };

    expect(editCardTableDraft(cardTable, draft).summary).toEqual([]);
  });

  it('新增卡片、角色與關鍵字各列一筆', () => {
    const draft = {
      ...emptyDraft(),
      additions: [
        { uid: 'A' + temporaryNumber, card: { id: '招式內部名稱', name: '新招式顯示名', kind: 'move' as const, cls: '共用' as const, traits: [], atk: 1, def: 1, combo: 1, expReq: 0, text: '' } },
        { uid: 'C' + temporaryNumber, character: { id: '角色內部名稱', name: '新角色顯示名', cls: '劍士' as const, hp: 20, expReq: 4, text: '', awakenText: '', pending: true } },
        { uid: 'K' + temporaryNumber, keyword: { name: '新關鍵字', group: '名詞', desc: '' } },
      ],
    };

    expect(editCardTableDraft(cardTable, draft).summary).toEqual([
      { uid: 'A' + temporaryNumber, name: '新招式顯示名', tab: '卡片', action: '新增' },
      { uid: 'C' + temporaryNumber, name: '新角色顯示名', tab: '角色', action: '新增' },
      { uid: 'K' + temporaryNumber, name: '新關鍵字', tab: '關鍵字', action: '新增' },
    ]);
  });
});

const newCard: CardData = {
  id: '', name: '', kind: 'move', cls: '共用', traits: [], atk: 2, def: 0, combo: 2, expReq: 0, text: '測試草稿效果。',
};

describe('卡表草稿編輯', () => {
  it('同一份草稿改名後可重用舊卡名，預覽、摘要和匯入保留各自的內部 id', () => {
    const initial = editCardTableDraft(cardTable, emptyDraft());
    const original = initial.cards.find(({ uid }) => uid === 'A12')!;
    const { id, name } = original.base;
    expect(id).toBe(name);
    const renamed = initial.edit(original.uid, 'name', '測試改名').draft!;
    const editing = editCardTableDraft(cardTable, renamed);
    expect(editing.add({ tab: '卡片', card: newCard }, '測試改名', () => 'A9999').error).toBeDefined();
    const added = editing.add({ tab: '卡片', card: newCard }, name, (prefix) => nextUid(cardTable, prefix, []));
    const preview = editCardTableDraft(cardTable, added.draft!);
    const rows = preview.cards.filter(({ uid }) => uid === original.uid || uid === added.uid);
    expect(rows.map(({ record }) => [record.id, record.name])).toEqual([[id, '測試改名'], [id + '1', name]]);
    expect(draftField(rows[0], 'name')).toEqual({ value: '測試改名', original: name, base: name });
    expect(preview.summary.map(({ uid, name }) => [uid, name])).toEqual([[original.uid, '測試改名'], [added.uid, name]]);

    const { table } = applyDiff(cardTable, makeDiff(cardTable, added.draft!, '0.98.3'));
    const imported = editCardTableDraft(table, emptyDraft()).cards.filter(({ uid }) => uid === original.uid || uid === added.uid);
    expect(imported.map(({ record }) => [record.id, record.name])).toEqual([[id, '測試改名'], [id + '1', name]]);
  });

  it('草稿關鍵字改名後保留排序，匯出再匯入仍在同一位置', () => {
    const initial = editCardTableDraft(cardTable, emptyDraft());
    const added = initial.add({ tab: '關鍵字', keyword: { name: '', group: '名詞', desc: '' } }, '測試舊關鍵字',
      (prefix) => nextUid(cardTable, prefix, []));
    const editing = editCardTableDraft(cardTable, added.draft!);
    const ordered = editing.move('keywords', added.uid!, initial.keywords[0].uid);
    const orderedEditor = editCardTableDraft(cardTable, ordered);
    expect(orderedEditor.edit(added.uid!, 'name', initial.keywords[1].base.name).error).toBe('此關鍵字名稱已使用。');
    const renamed = orderedEditor.edit(added.uid!, 'name', '測試新關鍵字').draft!;
    const preview = editCardTableDraft(cardTable, renamed);
    expect(preview.keywords[0]).toMatchObject({ uid: added.uid, record: { name: '測試新關鍵字' } });
    expect(preview.summary).toEqual([{ uid: added.uid, name: '測試新關鍵字', tab: '關鍵字', action: '新增' }]);

    const { table } = applyDiff(cardTable, makeDiff(cardTable, renamed, '0.98.3'));
    expect(table.keywords[0].name).toBe('測試新關鍵字');
    expect(table.uids[added.uid!]).toBe('測試新關鍵字');
  });

  it('刪除草稿卡會清理卡片與舊版新增卡排序，重建同名卡時不沿用原位置', () => {
    const removedId = '測試刪除草稿';
    const keptId = '測試保留草稿';
    const removedUid = 'A' + temporaryNumber;
    const keptUid = 'A' + (temporaryNumber + 1);
    const legacy = {
      ...emptyDraft(),
      additions: [
        { uid: removedUid, card: { ...newCard, id: removedId, name: removedId } },
        { uid: keptUid, card: { ...newCard, id: keptId, name: keptId } },
      ],
      edits: (['cards', 'added'] as const).map((uid) => {
        const base = orderOf(cardTable, uid);
        return { uid, field: 'order' as const, base, value: [...base, removedId, keptId] };
      }),
    };
    const removed = editCardTableDraft(cardTable, legacy).remove(removedUid);
    expect(removed.edits.map(({ value }) => (value as string[]).at(-1))).toEqual([keptId, keptId]);
    const legacyOnly = editCardTableDraft(cardTable, removed).reorder('cards');
    const added = editCardTableDraft(cardTable, legacyOnly).add({ tab: '卡片', card: newCard }, removedId, () => 'A' + (temporaryNumber + 2));
    expect(editCardTableDraft(cardTable, added.draft!).cards.filter(({ added }) => added).map(({ record }) => record.name))
      .toEqual([keptId, removedId]);
  });

  it('撤銷刪除會還原正式卡，已捨棄的欄位變更不會跟著回來', () => {
    const initial = editCardTableDraft(cardTable, emptyDraft());
    const original = initial.cards.find(({ uid }) => uid === 'A12')!;
    const edited = initial.edit(original.uid, 'name', '測試改名').draft!;
    const deleted = editCardTableDraft(cardTable, edited).remove(original.uid);
    const hidden = editCardTableDraft(cardTable, deleted);
    expect(hidden.pendingDeletions('cards')).toEqual([{ uid: original.uid, id: original.base.id }]);
    expect(hidden.cards.some(({ uid }) => uid === original.uid)).toBe(false);
    expect(hidden.summary).toEqual([]);
    const restored = editCardTableDraft(cardTable, hidden.restore(original.uid));
    expect(restored.cards.find(({ uid }) => uid === original.uid)?.record.name).toBe(original.base.name);
    expect(restored.hasChanges).toBe(false);
  });
});
