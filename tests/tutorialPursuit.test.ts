import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cardTable } from '../src/data/cardTableData';
import { TutorialSession } from '../src/net/session';
import type { RecordReporter } from '../src/stats/reporter';
import { setPlayTracker } from '../src/stats/analytics';
import { isLessonDone } from '../src/tutorial/completion';
import { gatePrompt } from '../src/tutorial/gate';
import { getLesson } from '../src/tutorial/lessons';
import { act, driveToEnd } from './tutorialDrive';

beforeEach(() => {
  const records = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => records.get(key) ?? null,
    setItem: (key: string, value: string) => records.set(key, value),
  });
});
afterEach(() => vi.unstubAllGlobals());

const view = (s: TutorialSession) => s.getState().view!;
const play = (s: TutorialSession, uid: string) => {
  const option = view(s).prompt!.options.find((o) => o.cardId === cardTable.uids[uid]);
  expect(option).toBeDefined();
  s.submit([option!.key]);
};

function reach(s: TutorialSession, text: string) {
  for (let i = 0; i < 30 && !s.getState().tutorial!.text.includes(text); i++) act(s);
  expect(s.getState().tutorial!.text).toContain(text);
}

function freePlay(reporter?: RecordReporter) {
  const s = new TutorialSession(reporter, getLesson(4));
  reach(s, '打贏這場戰鬥吧');
  s.advance();
  expect(s.getState().tutorial!.awaiting).toBe('free');
  return s;
}

describe('攻防、追擊與接續回合', () => {
  it('第 1 課雙方追擊失敗，逐次解釋兩邊傷害，玩家剩 1 張牌獲勝', () => {
    const s = new TutorialSession();
    reach(s, '雙方都很菜');
    const flips = s.getState().batch.frames.flatMap((f) => f.fx.type === 'flipResult' ? [f.fx] : []);
    expect(flips.map((fx) => [fx.player, fx.ok])).toEqual([[1, false], [0, false]]);
    expect(view(s).players.map((p) => p.pursuit.length)).toEqual([0, 0]);

    s.advance();
    const first = s.getState();
    expect(first.batch.frames.at(-1)?.fx).toMatchObject({ type: 'calc', dmg: [1, 9] });
    expect(first.tutorial!.highlight).toContainEqual({ kind: 'damage-result', owner: 'me' });
    s.advance();
    expect(s.getState().batch).toBe(first.batch);
    expect(s.getState().tutorial!.highlight).toContainEqual({ kind: 'damage-result', owner: 'opp' });

    s.advance();
    expect(view(s).winner).toBe(0);
    expect(view(s).players.map((p) => p.deckCount)).toEqual([1, 0]);
    expect(s.getState().batch.frames.some((f) => f.fx.type === 'return')).toBe(false);
    expect(isLessonDone(1)).toBe(false);
    s.advance();
    expect(isLessonDone(1)).toBe(true);
  });

  it('第 3 課停在我方追擊成功，第 4 課用同一個場面直接從傷害計算開始', () => {
    const pursuit = new TutorialSession(undefined, getLesson(3));
    reach(pursuit, '對手翻到');
    const failure = pursuit.getState();
    expect(failure.batch.frames.at(-1)?.fx).toMatchObject({ type: 'flipResult', player: 1, ok: false });
    expect(failure.view!.players[1].hand).toHaveLength(2);
    pursuit.advance();
    const success = pursuit.getState();
    expect(success.batch.frames.at(-1)?.fx).toMatchObject({ type: 'flipResult', player: 0, ok: true });
    expect(success.view!.players[0].pursuit.map((card) => card.id)).toEqual([cardTable.uids.A9]);
    expect(failure.view!.players[0]).toMatchObject({ atk: 5, def: 2 });
    expect(success.view!.players[0]).toMatchObject({ atk: 10, def: 2 });
    pursuit.advance();
    const lesson = pursuit.getState().tutorial!;
    expect(lesson.text).toContain('總攻擊從 5 增加到 10');
    expect(lesson.text).toContain('防禦力是 2，總防禦仍是 2');
    expect(lesson.highlight).toContainEqual({ kind: 'pursuit-card', owner: 'me', parts: ['atk', 'def'] });
    expect(lesson.highlight).toContainEqual({ kind: 'total', stat: 'def', owner: 'me' });
    driveToEnd(pursuit);
    expect(pursuit.getState().tutorial!.ending?.next).toMatchObject({ no: 4 });
    expect(view(pursuit).winner).toBeNull();
    expect(isLessonDone(3)).toBe(true);

    const fullTurn = new TutorialSession(undefined, getLesson(4));
    expect(fullTurn.getState().batch.frames.map((f) => f.fx.type)).toEqual(['calc']);
    expect(view(fullTurn).players).toEqual(success.view!.players);
    expect(view(fullTurn).players.map((p) => p.deckCount)).toEqual([10, 13]);

    fullTurn.advance();
    expect(fullTurn.getState().batch.frames.at(-1)?.fx).toMatchObject({ type: 'damage', dmg: [2, 6] });
    expect(view(fullTurn).players.map((p) => p.deckCount)).toEqual([8, 7]);
    fullTurn.advance();
    fullTurn.advance();
    expect(fullTurn.getState().batch.frames.at(-1)?.fx).toMatchObject({ type: 'return', count: [2, 1] });
    expect(view(fullTurn).players[0].exp.map((c) => c.id)).toEqual(['A19', 'A23', 'A9'].map((id) => cardTable.uids[id]));
  });

  it('重來本課會清掉停點、回到開場，未完成的課維持未完成', () => {
    const s = new TutorialSession();
    const opening = s.getState();
    reach(s, '雙方都很菜');
    s.restart();
    expect(s.getState().batch).toMatchObject({ fresh: true });
    expect(s.getState().tutorial).toEqual(opening.tutorial);
    expect(view(s)).toEqual(opening.view);
    expect(isLessonDone(1)).toBe(false);
    driveToEnd(s);
    expect(isLessonDone(1)).toBe(true);
  });
});

describe('第 4 課的自由操作與重試', () => {
  it.each([['A1', 'A23'], ['A23', null], ['A17', null]])('開場 %s 有合法的勝路', (first, again) => {
    const reporter: RecordReporter = { submit: vi.fn(), flush: async () => ({ sent: 0, left: 0 }) };
    const s = freePlay(reporter);
    const v = view(s);
    expect(v).toMatchObject({ turn: 2, first: 0, phase: '先手' });
    expect(v.players[0].exp).toHaveLength(4);
    expect(v.players[0].gear.map((c) => c.id)).toEqual([cardTable.uids.E4]);
    expect(gatePrompt(s.getState().tutorial, v.prompt)).toBe(v.prompt);
    expect(v.prompt!.options.map((o) => o.cardId).sort()).toEqual(['A1', 'A23', 'A17'].map((id) => cardTable.uids[id]).sort());
    play(s, first);
    if (again) play(s, again);
    expect(view(s).winner).toBe(0);
    expect(s.getState().tutorial!.ending?.next).toMatchObject({ no: 5 });
    expect(isLessonDone(4)).toBe(true);
    expect(reporter.submit).not.toHaveBeenCalled();
  });

  it('落敗後回到同一個出招提示，重試成功只記一次課程開始與完成', () => {
    const tracker = vi.fn();
    const restore = setPlayTracker(tracker);
    try {
      const s = freePlay();
      const checkpoint = view(s);
      play(s, 'A1');
      s.submit(['pass']);
      expect(view(s).winner).toBe(1);
      expect(s.getState().tutorial).toMatchObject({ retry: true, finished: false });
      expect(isLessonDone(4)).toBe(false);
      s.advance();
      expect(view(s)).toEqual(checkpoint);
      expect(s.getState().batch).toMatchObject({ frames: [], fresh: true });
      expect(s.getState().tutorial!.awaiting).toBe('free');
      expect(tracker.mock.calls).toEqual([['start', 'tutorial', 13]]);
      play(s, 'A1');
      play(s, 'A23');
      expect(s.getState().tutorial!.finished).toBe(true);
      expect(tracker.mock.calls).toEqual([['start', 'tutorial', 13], ['finish', 'tutorial', 13]]);
    } finally {
      restore();
    }
  });
});
