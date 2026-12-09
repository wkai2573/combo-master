import { describe, expect, it } from 'vitest';
import { cardTable } from '../src/data/cardTableData';
import { emptyDraft } from '../src/data/cardTableDraft';
import { temporaryNumber } from '../src/data/cardTableSync';
import { summarizeDraft } from '../src/cardTable/draftSummary';

describe('共編草稿摘要', () => {
  it('同一張卡的多個欄位只列一筆，並使用草稿卡名', () => {
    const draft = { ...emptyDraft(), edits: [
      { uid: 'A12', field: 'name' as const, base: '舊名', value: '新名' },
      { uid: 'A12', field: 'atk' as const, base: 2, value: 3 },
    ] };

    expect(summarizeDraft(cardTable, draft)).toEqual([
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

    expect(summarizeDraft(cardTable, draft)).toEqual([]);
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

    expect(summarizeDraft(cardTable, draft)).toEqual([
      { uid: 'A' + temporaryNumber, name: '新招式顯示名', tab: '卡片', action: '新增' },
      { uid: 'C' + temporaryNumber, name: '新角色顯示名', tab: '角色', action: '新增' },
      { uid: 'K' + temporaryNumber, name: '新關鍵字', tab: '關鍵字', action: '新增' },
    ]);
  });
});
