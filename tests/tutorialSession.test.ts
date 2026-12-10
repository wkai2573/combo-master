import { describe, expect, it, vi } from 'vitest';
import { cardTable } from '../src/data/cardTableData';
import { TutorialSession } from '../src/net/session';

describe('第 1 課的開場與操作提示', () => {
  it('對手先出招，前段說明與播放影格都藏起我方手牌，點擊之後才顯示', () => {
    const s = new TutorialSession();
    const opening = s.getState();
    expect(opening.view).toMatchObject({ me: 0, turn: 1, first: 1, prompt: null });
    expect(opening.view!.players[1].moves.map((c) => c.id)).toEqual([cardTable.uids.A8]);
    expect(opening.view!.players[0].hand).toEqual([]);
    expect(opening.batch.frames.every((f) => f.view.players[0].hand.length === 0)).toBe(true);
    expect(opening.batch.frames.map((f) => f.fx.type)).not.toContain('deal');
    expect(opening.tutorial).toMatchObject({ awaiting: 'click', text: expect.stringContaining('新人你好') });
    s.advance();
    expect(s.getState().view!.players[0].hand.map((c) => c.id)).toEqual(['A11', 'A15', 'A27'].map((id) => cardTable.uids[id]));
    expect(s.getState().tutorial).toMatchObject({ awaiting: { play: cardTable.uids.A11 }, text: expect.stringContaining('你的牌組只剩 3 張') });
    expect('cheat' in s).toBe(false);
  });

  it('等點擊時拒絕出牌，點擊後清掉訊息並通知訂閱者', () => {
    const s = new TutorialSession();
    const before = s.getState();
    s.submit(['c1']);
    expect(s.getState().message).not.toBe('');
    expect(s.getState().view).toBe(before.view);
    expect(s.getState().batch).toBe(before.batch);
    const listener = vi.fn();
    const off = s.subscribe(listener);
    s.advance();
    expect(s.getState().message).toBe('');
    expect(listener).toHaveBeenCalledOnce();
    off();
    s.submit(['c1']);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('離開後不再接受下一步或重來', () => {
    const s = new TutorialSession();
    s.leave();
    const before = s.getState();
    s.advance();
    s.restart();
    expect(s.getState()).toBe(before);
  });
});
