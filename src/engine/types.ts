import type { EquipSlot } from '../data/types';

export type PlayerId = 0 | 1;
export const other = (p: PlayerId): PlayerId => (p === 0 ? 1 : 0);

/**
 * 區域與順序約定：
 * - deck / rage：index 0 為最上方
 * - exp：index 0 為最前方（蓋X 從最前面的正面卡開始蓋）
 * - moves：index 0 為最底，最後一張為最上方（[頂] 所指的卡）
 */
export type ZoneName =
  | 'deck' | 'hand' | 'discard' | 'rage' | 'exp'
  | 'moves' | 'stunt' | 'pursuit' | 'gear' | 'buff';

export interface CardInst {
  uid: number;
  id: string;
  owner: PlayerId;
  zone: ZoneName;
  /** 經驗區：裏側 */
  covered: boolean;
  /** 增益：持續時間指示物 */
  counters: number;
}

export interface PlayerState {
  id: PlayerId;
  charId: string;
  zones: Record<ZoneName, CardInst[]>;
}

/**
 * 引擎擁有的回合紀錄，規則本身會讀它。卡片自己的回合狀態不在這裡，
 * 放在各效果來源宣告的狀態槽（GameState.slots）。
 */
export interface TurnFlags {
  /** 本回合出招張數 */
  played: [number, number];
  /** 本回合的破格容量上限 */
  breakCapacity: [number, number];
  opened: boolean;
  pursuitSuccess: [number, number];
  /** 實際承受的傷害（放進怒氣區的張數就是這個數字，被減免後的數字） */
  damageTaken: [number, number];
  /** 傷害計算時窗口期間，雙方將要承受的傷害；窗口裡的效果可以減少它，窗口結束才真正放進怒氣區 */
  damagePending: [number, number];
}

export type Phase =
  | '設置' | '回合開始' | '先手' | '反擊' | '追擊' | '傷害' | '歸還'
  | '抽牌' | '爆發' | '增益' | '回合結束' | '結束';

/** 能當起點的階段：戰鬥階段整塊進入，所以只有先手，反擊、追擊、傷害、歸還不能單獨進入 */
export type StartPhase = '回合開始' | '抽牌' | '爆發' | '增益' | '先手';

export interface GameState {
  players: [PlayerState, PlayerState];
  first: PlayerId;
  /** 開局（第 1 回合）的先攻方；先攻每回合交換，所以結束時的 first 不能反推它 */
  openingFirst: PlayerId;
  turn: number;
  phase: Phase;
  flags: TurnFlags;
  /** 本回合是否已收招 */
  passed: [boolean, boolean];
  log: string[];
  winner: PlayerId | 'draw' | null;
  winReason: string;
  /** 對局期間是否有任何一方開過作弊模式；開過就不會因為關閉而清除 */
  cheated: boolean;
  /** 是否因為玩家離線或認輸而結束（不是靠勝負規則分出的結果） */
  forfeited: boolean;
  /** 各玩家上次偵測時是否處於覺醒狀態；由未覺醒變成覺醒才算進入覺醒（見效果來源模組的覺醒偵測） */
  awakeSeen: [boolean, boolean];
  /** 卡片擁有的回合狀態（效果來源的狀態槽），每位玩家一份，回合開始清空 */
  slots: [Record<string, unknown>, Record<string, unknown>];
  /** 下個抽牌階段要跳過的玩家（Explosion! 這類跨回合的代價）；跳過後清除 */
  drawSkips: [boolean, boolean];
}

export interface Opt {
  key: string;
  label: string;
  uid?: number;
  cardId?: string;
  /** 這個選項是一張回應者看不到牌面的裏側卡：只有 uid（對得上經驗區的位置），沒有 cardId 與卡名 */
  hidden?: boolean;
}

/** 提示指定的放置區：戰鬥區、特技區、裝備增益區、經驗區 */
export type DropZone = 'moves' | 'stunt' | 'gear' | 'exp';

export interface StuntOption {
  move: Opt;
  costs: Opt[];
}

export type StuntPrompt =
  | { step: 'offer' | 'move'; choices: StuntOption[] }
  | { step: 'cost'; move: Opt }
  | { step: 'confirm' };

export interface Request {
  player: PlayerId;
  title: string;
  options: Opt[];
  min: number;
  max: number;
  /** 要求玩家把全部選項排好順序：回應是依序排好的選項 key（min、max 都是選項數） */
  ordered?: boolean;
  /** 選的是手牌時，放開後該去的區域（介面讓手牌拖曳使用）；沒有就不能拖曳 */
  dropZone?: DropZone;
  /** 回應者可見的特技出招步驟與合法組合 */
  stunt?: StuntPrompt;
  /** 後攻方這次收招會直接進入傷害計算 */
  passSkipsPursuit?: boolean;
}

export interface DeckSpec {
  charId: string;
  cards: string[];
}

/** 動畫影格附帶的演出資訊，介面依此決定要播什麼特效 */
export type FrameFx =
  | { type: 'phase' }
  | { type: 'info' }
  /** 爆發完成：1 張手牌放入經驗區，並已抽 2（這一格的桌面是爆發後的樣子） */
  | { type: 'burst'; player: PlayerId }
  /** 一個步驟（發動、付費、效果結果）做完，桌面有變化 */
  | { type: 'step' }
  /** 開局：雙方的牌組洗牌（手牌還是空的） */
  | { type: 'shuffle' }
  /** 開局：雙方抽起始手牌 */
  | { type: 'deal' }
  /** 勝負確定（這一格的桌面已經有勝負） */
  | { type: 'gameEnd'; winner: PlayerId | 'draw' }
  /** 橫幅：回合開頭，或戰鬥的主要階段（追擊、傷害計算）開始 */
  | { type: 'banner'; kind: 'turn'; turn: number; first: PlayerId }
  | { type: 'banner'; kind: 'phase'; name: string }
  /** 瞄準：牌組頂的牌放到牌組底（牌組只有張數，位置的變化看不出來，所以單獨錄一格） */
  | { type: 'aimSwap'; player: PlayerId }
  /** 卡片效果發動：介面把那張牌放大到中央（發動時還沒付費、效果還沒生效） */
  | { type: 'activate'; player: PlayerId; uid: number; cardId: string }
  | { type: 'draw' }
  | { type: 'play'; player: PlayerId; uid: number }
  | { type: 'pass'; player: PlayerId }
  /** 追擊判定翻開了一張牌（牌還在原處，尚未判定結果） */
  | { type: 'flip'; player: PlayerId; cardId: string }
  | { type: 'flipResult'; player: PlayerId; cardId: string; ok: boolean }
  /** 傷害計算：atk／def／dmg 皆以玩家編號為索引（dmg[p]＝玩家 p 要受到的傷害） */
  | { type: 'calc'; atk: [number, number]; def: [number, number]; dmg: [number, number] }
  | { type: 'damage'; dmg: [number, number] }
  /** 歸還：招式與追擊卡放入經驗區；count[p] 是玩家 p 歸還的張數 */
  | { type: 'return'; count: [number, number] }
  /** 支付費用：cover 是被蓋成裏側的經驗張數，rage 是捨棄的怒氣區張數（實際做到的數字） */
  | { type: 'cost'; player: PlayerId; cover: number; rage: number };

/** 各種影格停留的毫秒數（標準速度） */
export const FRAME_MS: Record<FrameFx['type'], number> = {
  phase: 750, info: 800, burst: 800, step: 600, activate: 1100, aimSwap: 900, banner: 700, shuffle: 900, deal: 900, gameEnd: 1500, draw: 550, play: 1000, pass: 800,
  flip: 1250, flipResult: 1150, calc: 2000, damage: 1500, return: 1000, cost: 600,
};

export interface GameSetup {
  decks: [DeckSpec, DeckSpec];
  seed?: number;
  /** 指定先攻（預設隨機） */
  first?: PlayerId;
  /** 錄製動畫影格（介面用；壓測與測試不需要） */
  animate?: boolean;
  /** 測試用：不洗牌 */
  noShuffle?: boolean;
  /** 測試用：設置完成（抽完起始手牌）後、第一個提示前，可改寫各區域 */
  afterSetup?: (g: import('./ops').GameCtx) => void;
  /** 指定起始階段（測試用，若未提供則從第 1 回合回合開始階段開始，並略過抽牌與爆發階段） */
  startPhase?: StartPhase;
  /** 僅執行指定階段（測試用，階段完成後結束，不推進後續階段） */
  singlePhase?: boolean;
}

export type { EquipSlot };
