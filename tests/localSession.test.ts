import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { presetDeck } from '../src/data/presetDecks';
import type { BotDifficulty } from '../src/engine/bot';
import { LocalSession } from '../src/net/session';
import type { BattleRecord } from '../src/stats/records';
import type { RecordReporter } from '../src/stats/reporter';

// 固定亂數種子，讓玩家先攻，第一次出招之後輪到機器人
// 戰績交給 reporter 依賴注入；測試傳入自己的接收器，直接看交出去了什麼
let captured: BattleRecord[] = [];
const testReporter: RecordReporter = {
  submit: (r) => captured.push(r),
  flush: async () => ({ sent: 0, left: 0 }),
};

beforeEach(() => {
  captured = [];
  vi.useFakeTimers();
  vi.setSystemTime(1);
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  });
});
const sessions: LocalSession[] = [];
afterEach(() => {
  sessions.splice(0).forEach((s) => s.leave());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function start(difficulty?: BotDifficulty) {
  const s = new LocalSession(
    { charId: '勇者', cards: presetDeck('勇者') }, { charId: '刺客', cards: presetDeck('刺客') },
    testReporter, difficulty,
  );
  sessions.push(s);
  return s;
}

/** 玩家用第一個選項回應目前的提示 */
const playFirst = (s: LocalSession) => {
  const prompt = s.getState().view!.prompt!;
  s.submit(prompt.options.slice(0, Math.max(1, prompt.min)).map((o) => o.key));
};

describe('單機練習', () => {
  it('開局就有視角、首批影格，狀態是進行中', () => {
    const st = start().getState();
    expect(st.status).toBe('playing');
    expect(st.view!.me).toBe(0);
    expect(st.batch.frames.length).toBeGreaterThan(0);
  });

  it('提交不合法的選項：顯示訊息，畫面其餘不變', () => {
    const s = start();
    const before = s.getState().batch.id;
    s.submit(['不存在的選項']);
    expect(s.getState().message).toContain('選項不合法');
    expect(s.getState().batch.id).toBe(before);
  });

  it('輪到機器人時延遲 900ms 才回應', () => {
    const s = start();
    playFirst(s);
    expect(s.getState().view!.waitingFor).toBe(1);
    const id = s.getState().batch.id;
    vi.advanceTimersByTime(899);
    expect(s.getState().batch.id).toBe(id);
    vi.advanceTimersByTime(1);
    expect(s.getState().batch.id).toBeGreaterThan(id);
  });

  it('用開局選定的難度決定電腦實際打出的招式', () => {
    const newcomer = start('beginner');
    const familiar = start();
    playFirst(newcomer);
    playFirst(familiar);
    vi.advanceTimersByTime(900);
    expect(newcomer.getState().view?.players[1].moves[0]?.id).toBe('快速組裝');
    expect(familiar.getState().view?.players[1].moves[0]?.id).toBe('順手牽羊');
  });

  it('新手普通出招卡住後，在單機對局完成特技出招並捨棄費用', () => {
    vi.setSystemTime(6);
    // 依這個種子的起始手牌，玩家出 5，新手接 2，玩家再出 2 將範圍縮成單點。
    const mine = Array<string>(30).fill('方塊2');
    mine[16] = '黑桃5';
    const theirs = Array<string>(30).fill('紅心7');
    theirs[23] = '黑桃2';
    theirs[29] = '黑桃3';
    theirs[25] = '黑桃4';
    theirs[16] = '黑桃9';
    theirs[8] = '梅花9';
    const s = new LocalSession({ charId: '勇者', cards: mine }, { charId: '刺客', cards: theirs }, testReporter, 'beginner');
    sessions.push(s);

    playFirst(s);
    vi.advanceTimersByTime(900);
    expect(s.getState().view?.players[1].moves.map((c) => c.id)).toEqual(['黑桃2']);
    playFirst(s);
    vi.advanceTimersByTime(4 * 900);

    const view = s.getState().view!;
    const cpu = view.players[1];
    expect(cpu.stunt.map((c) => c.id)).toEqual(['黑桃9']);
    expect(cpu.discard.map((c) => c.id)).toEqual(['梅花9']);
    expect(cpu.moves.map((c) => c.id)).toEqual(['黑桃2']);
    expect(cpu.breakCapacity).toEqual({ used: 1, limit: 1 });
    expect(view.prompt?.options.map((o) => o.label)).toContain('方塊2');

    playFirst(s);
    expect(s.getState().batch.frames.some(({ fx }) => fx.type === 'pass' && fx.player === 1)).toBe(true);
  });

  it('中手從單機對局的開局難度接到反擊，並完成評估選中的特技', () => {
    const s = start('intermediate');
    playFirst(s);
    vi.advanceTimersByTime(900);
    playFirst(s);
    vi.advanceTimersByTime(4 * 900);

    const spent = s.getState().batch.frames.find(({ fx, view }) =>
      fx.type === 'play' && fx.player === 1 && view.players[1].stunt.some(({ uid }) => uid === fx.uid),
    );
    expect(spent?.view.players[1]).toMatchObject({
      moves: [{ id: '順手牽羊' }],
      stunt: [{ id: '快速組裝' }],
      discard: [{ id: '毒藥' }],
      breakCapacity: { used: 1, limit: 1 },
    });
  });

  it('老手在反擊步驟往後模擬後才出招，選擇可能和原本的老手判斷不同', () => {
    // 同一個開局，原本的老手判斷接順手牽羊；往後模擬幾局後改接毒藥
    const s = start('veteran');
    playFirst(s);
    vi.advanceTimersByTime(900);
    expect(s.getState().view?.players[1].moves.map((c) => c.id)).toEqual(['毒藥']);
  });

  it('連續作弊不會讓機器人一直等', () => {
    const s = start();
    playFirst(s);
    expect(s.getState().view!.waitingFor).toBe(1);
    const id = s.getState().batch.id;
    // 機器人在 900ms 時出招；期間每 300ms 開關一次作弊，不應該重設它的計時
    vi.advanceTimersByTime(300);
    s.cheat!.setOn(true);
    vi.advanceTimersByTime(300);
    s.cheat!.setOn(false);
    const afterCheat = s.getState().batch.id;
    expect(afterCheat).toBeGreaterThan(id); // 作弊的發佈
    vi.advanceTimersByTime(300);
    expect(s.getState().batch.id).toBeGreaterThan(afterCheat); // 機器人照時間出招
  });

  it('作弊介面：開關、檢視、加入與移除手牌', async () => {
    const s = start();
    expect(s.cheat!.snapshot()).toBeNull();
    s.cheat!.setOn(true);
    expect(s.getState().cheatOn).toEqual([true, false]);
    expect(s.cheat!.snapshot()).not.toBeNull();
    const before = s.getState().view!.players[0].hand.length;
    expect(await s.cheat!.add(0, '黑桃9')).toBeNull();
    expect(s.getState().view!.players[0].hand).toHaveLength(before + 1);
    expect(await s.cheat!.remove(0, 99999)).toContain('手牌');
    s.cheat!.setOn(false);
    expect(s.getState().cheatOn).toEqual([false, false]);
  });

  it('離開後不再回應，機器人也不再出招', async () => {
    const s = start();
    playFirst(s);
    s.leave();
    const id = s.getState().batch.id;
    vi.advanceTimersByTime(5000);
    s.submit(['x']);
    s.cheat!.setOn(true);
    expect(await s.cheat!.add(0, '黑桃9')).toBe('已離開遊戲');
    expect(s.getState().batch.id).toBe(id);
    expect(s.getState().cheatOn).toEqual([false, false]);
  });
});

/** 玩家一律選第一個選項，機器人照時間出招，直到對局結束 */
function playToEnd(s: LocalSession) {
  for (let i = 0; i < 5000 && s.getState().status !== 'over'; i++) {
    if (s.getState().view!.prompt) playFirst(s);
    else vi.advanceTimersByTime(900);
  }
  expect(s.getState().status).toBe('over');
}

describe('單機練習：戰績', () => {
  it('對局正常打完留下一筆戰績：對手是電腦，欄位對得上最終畫面', () => {
    const s = start();
    expect(captured).toEqual([]);
    playToEnd(s);
    const v = s.getState().view!;
    const expected = v.winner === 'draw' ? 'draw' : v.winner === 0 ? 'win' : 'lose';
    expect(captured).toEqual([
      { version: expect.any(String), opponent: 'cpu', mine: '勇者', theirs: '刺客', outcome: expected, turns: v.turn, first: v.openingFirst === 0 },
    ]);
  });

  it('結束後再有更新也不會重複記錄', () => {
    const s = start();
    playToEnd(s);
    s.submit(['x']);
    vi.advanceTimersByTime(5000);
    expect(captured).toHaveLength(1);
  });

  it('對局期間開過作弊（即使後來關掉）就不記錄', () => {
    const s = start();
    s.cheat!.setOn(true);
    s.cheat!.setOn(false);
    playToEnd(s);
    expect(s.getState().view!.cheated).toBe(true);
    expect(captured).toEqual([]);
  });

  it('中途離開不記錄', () => {
    const s = start();
    playFirst(s);
    s.leave();
    vi.advanceTimersByTime(5000);
    expect(captured).toEqual([]);
  });
});
