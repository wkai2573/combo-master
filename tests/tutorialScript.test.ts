import { describe, expect, it } from 'vitest';
import { cardTable } from '../src/data/cardTableData';
import { TutorialSession } from '../src/net/session';
import { getLesson } from '../src/tutorial/lessons';
import { gatePrompt } from '../src/tutorial/gate';
import { act, driveToEnd } from './tutorialDrive';

describe('引導出招', () => {
  it('第 1 課只接受指定招式，對手收招的影格先於追加出招提示', () => {
    const s = new TutorialSession();
    s.advance();
    const defend = s.getState();
    const prompt = gatePrompt(defend.tutorial, defend.view!.prompt)!;
    expect(prompt.options.map((o) => o.cardId)).toEqual([cardTable.uids.A11]);
    s.submit(['pass']);
    const alternate = defend.view!.prompt!.options.find((option) => option.cardId === cardTable.uids.A15)!;
    s.submit([alternate.key]);
    expect(s.getState().view).toBe(defend.view);
    expect(s.getState().batch).toBe(defend.batch);
    act(s);
    const pass = s.getState();
    expect(pass.batch.frames.at(-1)?.fx).toMatchObject({ type: 'pass', player: 1 });
    expect(pass.view!.prompt).toBeNull();
    expect(pass.tutorial?.highlight).toContainEqual({ kind: 'pass-text', owner: 'opp' });
    s.advance();
    expect(s.getState().tutorial?.awaiting).toEqual({ play: cardTable.uids.A15 });
  });

  it('腳本指定了當下不能出的牌時報錯', () => {
    const lesson = getLesson(1);
    const chapter = { ...lesson.chapter, steps: [{ kind: 'opponent-play' as const, card: cardTable.uids.A7 }] };
    expect(() => new TutorialSession(undefined, { ...lesson, chapter })).toThrow('教學腳本');
  });

  it('第 4 課實際改變範圍，第二回合的後攻先收招會略過追擊', () => {
    const s = new TutorialSession(undefined, getLesson(4));
    const batches = new Map<number, ReturnType<typeof s.getState>['batch']['frames']>();
    const collect = () => batches.set(s.getState().batch.id, s.getState().batch.frames);
    collect();
    s.subscribe(collect);
    const texts = driveToEnd(s);
    expect(texts).toEqual(expect.arrayContaining([
      expect.stringContaining('2～8'), expect.stringContaining('6～8'), expect.stringContaining('略過追擊'),
    ]));
    const roundTwo = [...batches.values()].flat().filter((f) => f.view.turn === 2);
    expect(roundTwo.some((f) => f.fx.type === 'calc')).toBe(true);
    expect(roundTwo.some((f) => f.fx.type === 'flip')).toBe(false);
    expect(s.getState().tutorial?.ending?.next).toMatchObject({ no: 5 });
  });
});
