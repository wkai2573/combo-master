import { LESSONS } from '../src/tutorial/lessons';

/** 流量事件的原始資料列（對應伺服器的 events 資料表） */
export interface EventRow {
  name: 'visit' | 'start' | 'finish';
  visit_id: string;
  device_id: string;
  version: string;
  opponent: 'cpu' | 'player' | 'tutorial' | null;
  /** 只有教學的開始與完成才有；舊的教學事件是空的，報表歸為第 1 課 */
  lesson: number | null;
  created_at: number;
  last_seen_at: number;
  /** 造訪才有意義：分頁在前景可見的累計毫秒數 */
  active_ms: number;
}

export interface GroupStats {
  visits: number;
  devices: number;
  avgStaySeconds: number;
  medianStaySeconds: number;
  playedDevices: number;
  finishedDevices: number;
  starts: number;
  finishes: number;
}

export interface Summary {
  all: GroupStats & { returnedDevices: number };
  byDay: Array<GroupStats & { day: string; newDevices: number; returningDevices: number }>;
  byVersion: Array<GroupStats & { version: string }>;
  /** 對電腦與對玩家；教學另外依課程列在 byLesson */
  byOpponent: Array<{ opponent: 'cpu' | 'player'; starts: number; finishes: number; playedDevices: number; finishedDevices: number }>;
  /** 教學每一課一列，依固定課程編號排列。 */
  byLesson: Array<{ lesson: number; starts: number; finishes: number; playedDevices: number; finishedDevices: number }>;
}

/** 舊的教學事件沒有課程欄位，一律歸為第 1 課 */
const FIRST_LESSON = 1;

/** 日子依台北時間（UTC+8）切分 */
const TZ_OFFSET_MS = 8 * 60 * 60 * 1000;
const dayOf = (ts: number) => new Date(ts + TZ_OFFSET_MS).toISOString().slice(0, 10);

const distinct = (values: Iterable<string>) => new Set(values).size;
const median = (sorted: number[]) => {
  if (sorted.length === 0) return 0;
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/** 開始與打完只算真正的對局：教學另外在「依對戰類型」列出，不併進玩過與玩完（byOpponent 用 withTutorial 把它算回來） */
function groupStats(rows: EventRow[], withTutorial = false): GroupStats {
  const counted = (r: EventRow) => withTutorial || r.opponent !== 'tutorial';
  const visits = rows.filter((r) => r.name === 'visit');
  const starts = rows.filter((r) => r.name === 'start' && counted(r));
  const finishes = rows.filter((r) => r.name === 'finish' && counted(r));
  const stays = visits.map((v) => v.active_ms / 1000).sort((a, b) => a - b);
  return {
    visits: visits.length,
    // 人以所有事件去重：造訪被限流沒記到、但有開打的裝置也算一個人
    devices: distinct(rows.map((r) => r.device_id)),
    avgStaySeconds: stays.length ? Math.round(stays.reduce((a, b) => a + b, 0) / stays.length) : 0,
    medianStaySeconds: Math.round(median(stays)),
    playedDevices: distinct(starts.map((r) => r.device_id)),
    finishedDevices: distinct(finishes.map((r) => r.device_id)),
    starts: starts.length,
    finishes: finishes.length,
  };
}

const groupBy = <T>(rows: EventRow[], key: (r: EventRow) => T): Map<T, EventRow[]> => {
  const out = new Map<T, EventRow[]>();
  for (const r of rows) out.set(key(r), [...(out.get(key(r)) ?? []), r]);
  return out;
};

const compareVersion = (a: string, b: string) => {
  const [pa, pb] = [a.split('.').map(Number), b.split('.').map(Number)];
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pb[i] - pa[i];
  return 0;
};

export function summarize(rows: EventRow[]): Summary {
  // 每個裝置第一次出現的日子；某天第一次出現算新訪客，之前來過算回訪
  const firstDay = new Map<string, string>();
  const visitDays = new Map<string, Set<string>>();
  for (const r of rows) {
    const day = dayOf(r.created_at);
    if (!firstDay.has(r.device_id) || day < firstDay.get(r.device_id)!) firstDay.set(r.device_id, day);
    visitDays.set(r.device_id, (visitDays.get(r.device_id) ?? new Set()).add(day));
  }

  const byDay = [...groupBy(rows, (r) => dayOf(r.created_at))]
    .map(([day, group]) => {
      const visitors = new Set(group.map((r) => r.device_id));
      const newDevices = [...visitors].filter((d) => firstDay.get(d) === day).length;
      return { day, ...groupStats(group), newDevices, returningDevices: visitors.size - newDevices };
    })
    .sort((a, b) => b.day.localeCompare(a.day));

  const byVersion = [...groupBy(rows, (r) => r.version)]
    .map(([version, group]) => ({ version, ...groupStats(group) }))
    .sort((a, b) => compareVersion(a.version, b.version));

  const plays = (g: GroupStats) => ({ starts: g.starts, finishes: g.finishes, playedDevices: g.playedDevices, finishedDevices: g.finishedDevices });

  const byOpponent = [...groupBy(rows.filter((r) => r.opponent === 'cpu' || r.opponent === 'player'), (r) => r.opponent as 'cpu' | 'player')]
    .map(([opponent, group]) => ({ opponent, ...plays(groupStats(group)) }))
    .sort((a, b) => a.opponent.localeCompare(b.opponent));

  const byLesson = [...groupBy(rows.filter((r) => r.opponent === 'tutorial'), (r) => r.lesson ?? FIRST_LESSON)]
    .map(([lesson, group]) => ({ lesson, ...plays(groupStats(group, true)) }))
    .sort((a, b) => a.lesson - b.lesson);

  return {
    all: { ...groupStats(rows), returnedDevices: [...visitDays.values()].filter((days) => days.size >= 2).length },
    byDay,
    byVersion,
    byOpponent,
    byLesson,
  };
}

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : '0%');
const duration = (seconds: number) => (seconds >= 60 ? `${Math.floor(seconds / 60)} 分 ${seconds % 60} 秒` : `${seconds} 秒`);
export const OPPONENT_LABEL = { cpu: '對電腦', player: '對玩家' } as const;
export function lessonLabel(id: number) {
  const lesson = LESSONS.find((l) => l.id === id);
  if (lesson) return `第 ${lesson.no} 課 ${lesson.title}`;
  return id === 3 ? '爆發與經驗區（舊課）' : `課程 ${id}`;
}
/** 完成率：完成場次占開始場次；重來本課會多記一次開始，所以也反映有多少人中途放棄 */
export const completionRate = (starts: number, finishes: number) => pct(finishes, starts);

/** 終端機看的文字報告 */
export function formatReport(s: Summary): string {
  const a = s.all;
  if (a.visits === 0 && a.starts === 0) return '還沒有資料。';
  const lines = [
    '【總覽】',
    `造訪次數　${a.visits}`,
    `不重複裝置　${a.devices}（其中 ${a.returnedDevices} 個在 2 天以上來過）`,
    `停留時間　平均 ${duration(a.avgStaySeconds)}，中位數 ${duration(a.medianStaySeconds)}（只算分頁可見的時間，誤差約 30 秒）`,
    `玩過　${a.playedDevices}（${pct(a.playedDevices, a.devices)}）　開始 ${a.starts} 場`,
    `玩完　${a.finishedDevices}（${pct(a.finishedDevices, a.devices)}）　打完 ${a.finishes} 場（開始的場次裡 ${pct(a.finishes, a.starts)}）`,
    '',
    '【每日（台北時間）】日期　　　造訪　裝置　新訪客　回訪　停留中位數　玩過　玩完',
    ...s.byDay.map((d) =>
      [d.day, d.visits, d.devices, d.newDevices, d.returningDevices, duration(d.medianStaySeconds), d.playedDevices, d.finishedDevices].join('　'),
    ),
    '',
    '【依版本】版本　造訪　裝置　停留中位數　玩過　玩完',
    ...s.byVersion.map((v) => [v.version, v.visits, v.devices, duration(v.medianStaySeconds), v.playedDevices, v.finishedDevices].join('　')),
    '',
    '【依對戰類型】類型　開始場次　打完場次　玩過裝置　玩完裝置',
    ...s.byOpponent.map((o) => [OPPONENT_LABEL[o.opponent], o.starts, o.finishes, o.playedDevices, o.finishedDevices].join('　')),
    '',
    '【教學（不併進上面的總覽、每日、依版本）】課程　開始　完成　完成率',
    ...s.byLesson.map((l) => [lessonLabel(l.lesson), l.starts, l.finishes, completionRate(l.starts, l.finishes)].join('　')),
  ];
  return lines.join('\n');
}
