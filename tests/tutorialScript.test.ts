import { describe, expect, it } from 'vitest';
import { cardTable } from '../src/data/cardTableData';
import { TutorialSession } from '../src/net/session';
import { getLesson } from '../src/tutorial/lessons';
import { gatePrompt } from '../src/tutorial/gate';
import { act } from './tutorialDrive';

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

  it('第 2 課用同一張牌示範範圍縮小，停在玩家自動收招', () => {
    const s = new TutorialSession(undefined, getLesson(2));
    const example = cardTable.uids.A13;
    act(s);
    expect(s.getState().tutorial?.text).toContain('2～8，兩端都算');
    act(s);
    const exampleHighlight = { kind: 'hand-card', cardId: example, parts: ['combo'] };
    expect(s.getState().tutorial?.highlight).toContainEqual(exampleHighlight);
    act(s);
    expect(s.getState().view?.prompt?.options.map((o) => o.cardId)).toContain(example);

    act(s);
    const narrowed = s.getState();
    expect(narrowed.tutorial?.text).toContain('範圍縮到 6～8');
    expect(narrowed.tutorial?.highlight).toContainEqual(exampleHighlight);
    expect(narrowed.view?.players[0].hand.map((c) => c.id)).toEqual([example]);
    expect(narrowed.batch.frames.at(-1)?.fx).toMatchObject({ type: 'pass', player: 0 });
    act(s);
    expect(s.getState().batch).toBe(narrowed.batch);
    expect(s.getState().tutorial?.ending?.next).toMatchObject({ no: 3 });
  });
});
