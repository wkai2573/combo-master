import { getCard, getCharacter } from '../data/cards';
import { other, type FrameFx, type Phase, type PlayerId, type StartPhase } from '../engine/types';
import type { Frame, GameView } from '../engine/view';

/** 我方（學習的玩家）或對手 */
export type Side = 'me' | 'opp';

/**
 * 高亮目標：用抽象名稱描述要指的東西，不綁定畫面元素，由電腦版與手機版各自對應到畫面上的元素。
 */
export type HighlightTarget =
  /** 雙方戰鬥區 */
  | { kind: 'combat-zones' }
  /** 雙方招式卡疊最上方的連擊值 */
  | { kind: 'top-combos' }
  /** 我方手牌中的某張牌（同名的牌都算） */
  | { kind: 'hand-card'; cardId: string; parts?: StatPart[] }
  /** 某一方戰鬥區中的某幾張牌（同名的牌都算） */
  | { kind: 'combat-cards'; owner: Side; cardId: string }
  | { kind: 'combat-side'; owner: Side }
  /** 某一方的「收招」文字 */
  | { kind: 'pass-text'; owner: Side }
  /** 回合步驟中的追擊步驟（手機版面沒有步驟列，是戰鬥區中央的提示） */
  | { kind: 'pursuit-step' }
  | { kind: 'phase'; phase: Phase }
  | { kind: 'initiative' }
  | { kind: 'break-capacity'; owner: Side }
  | { kind: 'prompt-option'; key: string }
  /** 某一方牌組的張數 */
  | { kind: 'deck-count'; owner: Side }
  /** 某一方的牌組 */
  | { kind: 'deck'; owner: Side }
  /** 某一方手牌的張數 */
  | { kind: 'hand-count'; owner: Side }
  /** 追擊判定翻出的那張牌；有 parts 就只指它的連擊值、攻擊力、防禦力 */
  | { kind: 'judge-card'; parts?: StatPart[] }
  /** 「追擊成功」或「追擊失敗」文字 */
  | { kind: 'result-text'; ok: boolean }
  /** 某一方追擊卡疊中的追擊卡，只指它的攻擊力、防禦力 */
  | { kind: 'pursuit-card'; owner: Side; parts: StatPart[] }
  /** 雙方的總攻擊或總防禦 */
  | { kind: 'total'; stat: 'atk' | 'def'; owner?: Side }
  | { kind: 'damage-result'; owner: Side }
  /** 某一方的經驗區（電腦版是整個經驗區，手機版是經驗牌堆或經驗區標籤） */
  | { kind: 'exp-zone'; owner: Side }
  /** 某一方的覺醒標示（角色資訊列上的「覺醒」標籤） */
  | { kind: 'awaken-mark'; owner: Side }
  /** 某一方的怒氣區（牌堆，只有牌背與張數） */
  | { kind: 'rage-zone'; owner: Side }
  /** 某一方的裝備增益區 */
  | { kind: 'gear-zone'; owner: Side };

export type StatPart = 'combo' | 'atk' | 'def' | 'exp';

/** 說明文字依哪個桌面帶入數值：view 是顯示中的桌面；停在影格時 frame 是那一格 */
export interface TextContext {
  view: GameView;
  frame?: Frame;
}

/** 說明文字：可以依桌面帶入實際的數值，數字不寫死在腳本裡。文字裡的換行就是顯示時的換行 */
export type TutorialText = string | ((ctx: TextContext) => string);

/** 說明文字依目前的桌面帶入數值 */
export const resolveText = (text: TutorialText, ctx: TextContext): string => (typeof text === 'string' ? text : text(ctx));

/** 要停在哪一格影格：從還沒送出的影格裡，找第一個符合的 */
export type FrameMatch =
  | { fx: 'pass'; player: Side }
  | { fx: 'play'; player: Side; card: string }
  | { fx: 'stunt'; player: Side }
  | { fx: 'banner'; name: string }
  | { fx: 'flip'; player: Side }
  | { fx: 'flip-result'; player: Side; ok: boolean }
  | { fx: 'calc' }
  | { fx: 'damage' }
  | { fx: 'draw' }
  | { fx: 'turn-end' }
  | { fx: 'game-end' }
  /** 爆發完成：手牌放進經驗區、抽完 2 張之後 */
  | { fx: 'burst'; player: Side }
  /** 覺醒標示出現：爆發完成的那一格，而且那一格的經驗區剛好達到覺醒經驗 */
  | { fx: 'awakened'; player: Side }
  /** 歸還步驟：招式與追擊卡放進經驗區 */
  | { fx: 'return' }
  /** 費用支付：蓋 X 或怒 X 做完的那一格 */
  | { fx: 'cost'; player: Side }
  /** 效果結果：下一個效果做完、顯示結果的那一格 */
  | { fx: 'info' }
  /** 牌飛入怒氣區：這一方受到傷害、牌組的牌放進怒氣區的那一格 */
  | { fx: 'rage-in'; player: Side };

const sideOf = (player: PlayerId, me: PlayerId): Side => (player === me ? 'me' : 'opp');

export function matchesFrame(m: FrameMatch, frame: Frame, me: PlayerId): boolean {
  const fx = frame.fx;
  switch (m.fx) {
    case 'pass': return fx.type === 'pass' && sideOf(fx.player, me) === m.player;
    case 'play': return fx.type === 'play' && sideOf(fx.player, me) === m.player
      && frame.view.players[fx.player].moves.some((card) => card.uid === fx.uid && card.id === m.card);
    case 'stunt': return fx.type === 'play' && sideOf(fx.player, me) === m.player
      && frame.view.players[fx.player].stunt.some((card) => card.uid === fx.uid);
    case 'banner': return fx.type === 'banner' && fx.kind === 'phase' && fx.name === m.name;
    case 'flip': return fx.type === 'flip' && sideOf(fx.player, me) === m.player;
    case 'flip-result': return fx.type === 'flipResult' && sideOf(fx.player, me) === m.player && fx.ok === m.ok;
    case 'calc': return fx.type === 'calc';
    case 'damage': return fx.type === 'damage';
    case 'draw': return fx.type === 'draw';
    case 'turn-end': return fx.type === 'phase' && frame.view.phase === '回合結束';
    case 'game-end': return fx.type === 'gameEnd';
    case 'burst': return fx.type === 'burst' && sideOf(fx.player, me) === m.player;
    case 'awakened': {
      if (fx.type !== 'burst' || sideOf(fx.player, me) !== m.player) return false;
      const pv = frame.view.players[fx.player];
      return pv.exp.length >= getCharacter(pv.charId).expReq;
    }
    case 'return': return fx.type === 'return';
    case 'cost': return fx.type === 'cost' && sideOf(fx.player, me) === m.player;
    case 'info': return fx.type === 'info';
    case 'rage-in': return fx.type === 'damage' && fx.dmg[m.player === 'me' ? me : other(me)] > 0;
  }
}

/**
 * 教學的一步：
 * - explain：顯示文字與高亮目標，等玩家點畫面。接在停在影格後面時，畫面維持停住的那一格
 * - opponent-play：對手照腳本回應目前的提示，打出指定的牌
 * - opponent-skip：對手略過目前可略過的提示，也就是不爆發
 * - opponent-pass：對手在反擊步驟收招
 * - auto-play、auto-skip：重放玩家的指定出牌或略過
 * - play：顯示文字，要求玩家選擇手牌中指定的牌（這張牌會高亮），其他選擇與略過都被拒絕
 * - choose：顯示文字，要求玩家選擇提示裡指定的按鈕選項，像是確認發動，其他選擇、不發動與略過都被拒絕
 * - at-frame：把影格送到符合條件的那一格為止，剩下的先扣著，顯示說明等玩家點畫面；點完才繼續送
 * - free-play：交還操作權，直到分出勝負
 */
export type TutorialStep =
  | { kind: 'explain'; text: TutorialText; highlight?: HighlightTarget[]; hideSpotlight?: boolean }
  | { kind: 'opponent-play'; card: string }
  | { kind: 'opponent-pass' }
  | { kind: 'opponent-skip' }
  | { kind: 'auto-play'; card: string }
  | { kind: 'auto-skip' }
  | { kind: 'play'; card: string; text: TutorialText; highlight?: HighlightTarget[] }
  | { kind: 'choose'; key: string; text: TutorialText; highlight?: HighlightTarget[] }
  | { kind: 'at-frame'; match: FrameMatch; text: TutorialText; highlight?: HighlightTarget[]; hideHand?: boolean; skipEarlier?: boolean }
  | { kind: 'free-play'; goal: string; opponentCard: string };

/** 經驗區預設的一張牌：寫卡名是表側，要裏側就寫成物件 */
export type PresetCard = string | { id: string; covered: true };

/**
 * 一位玩家各區域預設的內容（戰鬥區不預設）。清單由上往下就是該區域的順序：
 * 怒氣區的第一張在最上方，經驗區的第一張在最前方。預設進去的牌不計入牌組。
 */
export interface ZonePresets {
  discard?: string[];
  rage?: string[];
  exp?: PresetCard[];
  gear?: string[];
  buff?: string[];
}

/** 一章教學：牌面配置，加上一串依序執行的步驟 */
export interface TutorialChapter {
  /** 玩家 A 是學習的玩家，玩家 B 是對手 */
  characters: [string, string];
  first: PlayerId;
  /** 雙方的起始手牌；牌組不洗牌，同一份清單由上往下就是牌組頂到底 */
  hands: [string[], string[]];
  decks: [string[], string[]];
  /**
   * 起始階段。指定後，之後的階段照常進行，不再略過抽牌與爆發；沒指定就從戰鬥階段開始（略過抽牌與爆發）。
   * 覺醒是邊緣偵測：開局已經達到覺醒經驗不算進入覺醒，所以要示範進入覺醒，預設的經驗區必須少於門檻。
   */
  startPhase?: StartPhase;
  /** 雙方各區域預設的內容 */
  zones?: [ZonePresets, ZonePresets];
  steps: TutorialStep[];
}

/** 課程結束畫面：標題、一句話總結，與「下一課」按鈕的去向 */
export interface TutorialEnding {
  heading: string;
  summary: string;
  /** 還有下一課就去那一課；最後一課改成開始單機練習 */
  next: { kind: 'lesson'; no: number; label: string } | { kind: 'practice'; label: string };
}

/** 場次對外提供的教學進度 */
export interface TutorialProgress {
  /** 目前步驟的說明文字（已帶入數值）；腳本走完時是空字串 */
  text: string;
  highlight: HighlightTarget[];
  /** 玩家現在能點進下一步、自由操作、選指定項目，或已經進入結束畫面。 */
  awaiting: 'click' | 'free' | { play: string } | { choose: string } | null;
  /** 自由操作時輸或平手，可回到交還操作權的局面。 */
  retry?: boolean;
  hideSpotlight?: boolean;
  /** 腳本走完，到了教學結束畫面 */
  finished: boolean;
  /** 結束畫面的內容；腳本還沒走完時是 null */
  ending: TutorialEnding | null;
}

/** 範圍兩端：雙方招式卡疊最上方的連擊值，小的在前；有一方沒有招式就沒有範圍 */
export function comboRange(view: GameView): [number, number] | null {
  const tops = view.players.map((p) => p.moves.at(-1)?.id);
  if (tops.some((id) => !id)) return null;
  const [a, b] = tops.map((id) => getCard(id!).combo);
  return [Math.min(a, b), Math.max(a, b)];
}

/** 停在影格的說明才有那一格；拿來用在別的步驟是腳本寫錯了 */
export function fxOf<T extends FrameFx['type']>({ frame }: TextContext, type: T): Extract<FrameFx, { type: T }> {
  if (frame?.fx.type !== type) throw new Error(`教學腳本：這段說明要用在停在「${type}」影格的步驟`);
  return frame.fx as Extract<FrameFx, { type: T }>;
}

/** 傷害計算：我方打對手、對手打我方，各一行，帶入這一局實際的數字 */
export const calcText = (ctx: TextContext): string => {
  const { atk, def, dmg } = fxOf(ctx, 'calc');
  const me = ctx.view.me;
  const opp = me === 0 ? 1 : 0;
  const line = (attacker: string, defender: string, victim: string, a: number, d: number, hurt: number) =>
    `${attacker}總攻擊 ${a} − ${defender}總防禦 ${d} = ${victim}受到 ${hurt} 點傷害${a < d ? '（不會小於 0）' : ''}`;
  return `${line('你的', '對手', '對手', atk[me], def[opp], dmg[opp])}
${line('對手的', '你的', '你', atk[opp], def[me], dmg[me])}
點擊畫面進入下一步。`;
};

export const repeat = (id: string, n: number) => Array.from({ length: n }, () => id);

/** 說明文字結尾提示玩家點擊 */
export const NEXT = '\n點擊畫面進入下一步。';
