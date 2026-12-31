import type { Pack, Question } from "./pack.ts";

export type Phase = "lobby" | "board" | "final" | "tiebreak" | "results";

export interface Player {
  id: string;
  name: string;
  score: number;
}

export type QuestionStage =
  | "hidden"
  | "open"
  | "answering"
  | "cat_give"
  | "cat_value"
  | "cat_open"
  | "auction_bid"
  | "auction_open"
  | "modifier_buzz"
  | "modifier_choice"
  | "modifier_done"
  | "done";

/** Модификатор — клетка без вопроса: кто первым нажал кнопку, того и приз (или наказание). */
export type ModifierKind = "flip" | "jackpot" | "dummy" | "rob" | "double" | "generous" | "hint" | "swap";

export interface ModifierDef {
  kind: ModifierKind;
  title: string;
  icon: string;
  desc: string;
  /** Нужно выбрать соперника (у кого забрать / с кем поменяться). */
  needsTarget?: boolean;
}

export const MODIFIER_LIST: ModifierDef[] = [
  { kind: "flip", title: "Плюс на минус", icon: "🔄", desc: "Счёт получившего меняет знак." },
  { kind: "jackpot", title: "Джекпот", icon: "🎰", desc: "+2000 очков получившему." },
  { kind: "double", title: "Удвоение", icon: "✖️", desc: "Счёт получившего удваивается." },
  { kind: "rob", title: "Забери 500", icon: "🦹", desc: "Получивший забирает 500 у выбранного соперника.", needsTarget: true },
  { kind: "swap", title: "Обмен", icon: "🔀", desc: "Получивший меняется счётом с выбранным соперником.", needsTarget: true },
  { kind: "generous", title: "Щедрость", icon: "🎁", desc: "−500 получившему, +500 каждому другому." },
  { kind: "hint", title: "Подсказка", icon: "💡", desc: "Жетон подсказки: ведущий один раз поможет с ответом." },
  { kind: "dummy", title: "Пустышка", icon: "🫧", desc: "Ничего не происходит." },
];

export const MODIFIERS: Record<ModifierKind, ModifierDef> = MODIFIER_LIST.reduce(
  (acc, m) => ((acc[m.kind] = m), acc),
  {} as Record<ModifierKind, ModifierDef>,
);

/** Суммы для модификаторов. */
export const MOD_JACKPOT = 2000;
export const MOD_STEP = 500;

export interface ModifierState {
  /** Вид модификатора (скрыт от игроков, пока никто не нажал). */
  kind: ModifierKind | null;
  /** Кто забрал модификатор. */
  holder: string | null;
  /** Кого выбрали для «Забери»/«Обмен». */
  target: string | null;
  /** Применён ли эффект. */
  applied: boolean;
  /** Что произошло — текст для экрана. */
  text: string;
}

export interface Buzz {
  pid: string;
  t: number;
}

export interface CurrentQuestion {
  key: string;
  ci: number;
  qi: number;
  value: number;
  stage: QuestionStage;
  /** На вопрос отвечает только один игрок (кот в мешке, аукцион). */
  solo: boolean;
  answering: string | null;
  excluded: string[];
  buzzes: Buzz[];
  holder: string | null;
  bids: Record<string, number>;
  auctionWinner: string | null;
  auctionBid: number | null;
  revealed: boolean;
  outcome: { pid: string; correct: boolean; delta: number } | null;
  /** Клетка-модификатор: без вопроса, сюрприз тому, кто первым нажмёт кнопку. */
  modifier: ModifierState | null;
}

export interface FinalState {
  stage: "topics" | "stakes" | "question" | "reveal";
  /** Индексы тем, которые ещё не убрали. */
  remaining: number[];
  order: string[];
  turn: number;
  eligible: string[];
  stakes: Record<string, number>;
  chosen: number | null;
  revealed: boolean;
  judgments: Record<string, boolean | null>;
}

export interface TiebreakState {
  index: number;
  /** hidden — вопрос ещё не открыт; question — виден вопрос (ответа нет!); reveal — показан ответ. */
  stage: "hidden" | "question" | "reveal";
  judgments: Record<string, boolean | null>;
  finished: boolean;
  contenders: string[];
}

export interface TimerState {
  endsAt: number | null;
  duration: number;
}

const uid = () => Math.random().toString(36).slice(2, 10);

export interface Action {
  type: string;
  [k: string]: any;
}

/** Что из модификатора видно зрителям/игрокам, а что — только ведущему. */
function modifierForRole(m: ModifierState, role: "host" | "tv" | "player") {
  const isHost = role === "host";
  const opened = !!m.holder || m.applied;
  return {
    kind: isHost || opened ? m.kind : null,
    holder: m.holder,
    target: m.target,
    applied: m.applied,
    text: opened ? m.text : null,
    // пока никто не нажал — только интрига
    pending: !opened,
  };
}

export class Game {
  room: string;
  pack: Pack;
  packs: { id: string; title: string; pack: Pack }[];
  phase: Phase = "lobby";
  players: Player[] = [];
  round = 0;
  picker: string | null = null;
  used = new Set<string>();
  current: CurrentQuestion | null = null;
  timer: TimerState = { endsAt: null, duration: 0 };
  final: FinalState = {
    stage: "topics",
    remaining: [],
    order: [],
    turn: 0,
    eligible: [],
    stakes: {},
    chosen: null,
    revealed: false,
    judgments: {},
  };
  tiebreak: TiebreakState = { index: 0, stage: "hidden", judgments: {}, finished: false, contenders: [] };
  /** Сколько клеток-модификаторов в каждом раунде (0 — выключить). */
  modifierCount = 3;
  /** Где лежат модификаторы: ключ "раунд:категория:вопрос" → вид. */
  modifiers: Record<string, ModifierKind> = {};
  /** Жетоны подсказки у игроков. */
  hints: Record<string, number> = {};
  winnerId: string | null = null;
  message = "";
  sound: { kind: string; seq: number; data?: string } = { kind: "", seq: 0 };

  constructor(packs: { id: string; title: string; pack: Pack }[], room: string) {
    this.packs = packs;
    this.pack = packs[0].pack;
    this.room = room;
    this.players = [
      { id: uid(), name: "Игрок 1", score: 0 },
      { id: uid(), name: "Игрок 2", score: 0 },
      { id: uid(), name: "Игрок 3", score: 0 },
    ];
  }

  // ---------- helpers ----------

  q(ci: number, qi: number, r = this.round): Question | null {
    const round = this.pack.rounds[r];
    if (!round) return null;
    const cat = round.categories[ci];
    if (!cat) return null;
    return cat.questions[qi] ?? null;
  }

  key(ci: number, qi: number, r = this.round) {
    return `${r}:${ci}:${qi}`;
  }

  /** Ключ ячейки для состояния «сыграно» (уникален внутри раунда). */
  usedKey(ci: number, qi: number, r = this.round) {
    return `${r}:${ci}:${qi}`;
  }

  roundValues(r = this.round): number[] {
    const round = this.pack.rounds[r];
    if (!round) return [];
    if (round.values && round.values.length) return round.values;
    const vals = new Set<number>();
    for (const c of round.categories) for (const q of c.questions) vals.add(q.value);
    return [...vals].sort((a, b) => a - b);
  }

  player(id: string | null): Player | null {
    return this.players.find((p) => p.id === id) ?? null;
  }

  score(id: string) {
    const p = this.player(id);
    if (!p) return 0;
    p.score += 0;
    return p.score;
  }

  addScore(id: string, delta: number) {
    const p = this.player(id);
    if (p) p.score += delta;
  }

  beep(kind: string, data?: string) {
    this.sound = { kind, seq: this.sound.seq + 1, data };
  }

  allUsed(r = this.round) {
    const round = this.pack.rounds[r];
    if (!round) return true;
    for (let ci = 0; ci < round.categories.length; ci++) {
      for (let qi = 0; qi < round.categories[ci].questions.length; qi++) {
        if (!this.used.has(this.usedKey(ci, qi, r))) return false;
      }
    }
    return true;
  }

  lowestPlayerId(): string | null {
    if (!this.players.length) return null;
    const sorted = [...this.players].sort((a, b) => a.score - b.score);
    return sorted[0].id;
  }

  /** Ведущий вручную задаёт счёт игроку. */
  setScore(pid: string, score: number) {
    const p = this.player(pid);
    if (!p) return "Игрок не найден";
    const v = Math.round(Number(score));
    if (!Number.isFinite(v)) return "Некорректный счёт";
    p.score = v;
    return null;
  }

  /** Ведущий вручную начисляет/списывает очки (может уйти в минус). */
  addPoints(pid: string, delta: number) {
    const p = this.player(pid);
    if (!p) return "Игрок не найден";
    const v = Math.round(Number(delta));
    if (!Number.isFinite(v) || v === 0) return "Укажите сумму";
    p.score += v;
    return null;
  }

  /** Ведущий вручную передаёт право выбора вопроса. */
  setPicker(pid: string) {
    const p = this.player(pid);
    if (!p) return "Игрок не найден";
    this.picker = p.id;
    return null;
  }

  maxScore(): number {
    return this.players.reduce((m, p) => Math.max(m, p.score), 0);
  }

  leaders(ids?: string[]): Player[] {
    const pool = ids && ids.length ? this.players.filter((p) => ids.includes(p.id)) : this.players;
    const list = pool.length ? pool : this.players;
    const max = list.reduce((m, p) => Math.max(m, p.score), -Infinity);
    return list.filter((p) => p.score === max);
  }

  // ---------- snapshot ----------

  snapshot(role: "host" | "tv" | "player", pid?: string) {
    const isHost = role === "host";
    const round = this.pack.rounds[this.round];
    const current = this.current;
    const q = current ? this.q(current.ci, current.qi) : null;
    const showAnswer = !!current && current.revealed;

    let cur: any = null;
    if (current && q) {
      cur = {
        key: current.key,
        ci: current.ci,
        qi: current.qi,
        value: current.value,
        stage: current.stage,
        solo: current.solo,
        answering: current.answering,
        excluded: current.excluded,
        buzzes: current.buzzes.map((b) => ({ pid: b.pid, t: b.t })),
        holder: current.holder,
        bids: current.bids,
        auctionWinner: current.auctionWinner,
        auctionBid: current.auctionBid,
        revealed: current.revealed,
        outcome: current.outcome,
        text: q.text,
        modifier: current.modifier ? modifierForRole(current.modifier, role) : null,
        answer: showAnswer ? q.answer : null,
        hostAnswer: isHost ? q.answer : null,
        image: q.image ?? null,
        special: q.special ?? null,
        catTheme: q.catTheme ?? null,
        category: round?.categories[current.ci]?.name ?? "",
      };
    }

    const fin = this.final;
    const finalOut: any = {
      stage: fin.stage,
      remaining: fin.remaining,
      order: fin.order,
      turn: fin.turn,
      eligible: fin.eligible,
      chosen: fin.chosen,
      revealed: fin.revealed,
      judgments: fin.judgments,
      stakes: isHost || fin.stage === "reveal" ? fin.stakes : {},
      topic: fin.chosen != null ? this.pack.final?.topics[fin.chosen] ?? null : null,
      answer: fin.chosen != null && (fin.revealed || isHost) ? this.pack.final?.topics[fin.chosen]?.answer ?? null : null,
      text:
        fin.chosen != null && (fin.stage === "question" || fin.stage === "reveal")
          ? this.pack.final?.topics[fin.chosen]?.text ?? null
          : null,
      removingPid: fin.remaining.length > 1 && fin.order.length ? fin.order[fin.turn % fin.order.length] : null,
    };

    const tbQuestions = (this.pack.tiebreak ?? []).map((t, i) => ({
      value: t.value,
      // Текст вопроса виден только на открытом вопросе, ответ — только после раскрытия.
      text: i === this.tiebreak.index && this.tiebreak.stage !== "hidden" ? t.text : null,
      answer: (this.tiebreak.stage === "reveal" || isHost) ? t.answer : null,
      image: t.image ?? null,
    }));

    return {
      room: this.room,
      phase: this.phase,
      title: this.pack.title ?? "Свояк",
      description: this.pack.description ?? "",
      packId: this.packs.find((p) => p.pack === this.pack)?.id ?? "",
      packList: this.packs.map((p) => ({ id: p.id, title: p.title })),
      round: this.round,
      roundTitle: round?.title ?? "",
      roundsTotal: this.pack.rounds.length,
      values: round ? this.roundValues() : [],
      categories:
        round?.categories.map((c, ci) => ({
          name: c.name,
          cells: c.questions.map((qq, qi) => ({
            ci,
            qi,
            key: this.key(ci, qi),
            value: qq.value,
            used: this.used.has(this.usedKey(ci, qi, this.round)),
            // Вид клетки (кот/аукцион) не раскрываем заранее — сюрприз откроется при выборе клетки.
            special: null,
          })),
        })) ?? [],
      players: this.players.map((p) => ({ id: p.id, name: p.name, score: p.score, hints: this.hints[p.id] ?? 0 })),
      picker: this.picker,
      current: cur,
      allUsed: this.allUsed(),
      timer: this.timer,
      final: finalOut,
      finalTopics:
        this.pack.final && (this.phase === "final" || this.phase === "tiebreak" || this.phase === "results")
          ? this.pack.final.topics.map((t, i) => ({ index: i, name: t.name }))
          : null,
      modifierCount: this.modifierCount,
      modifierKinds: MODIFIER_LIST.map((m) => ({ kind: m.kind, title: m.title, icon: m.icon, desc: m.desc })),
      tiebreak: {
        index: this.tiebreak.index,
        stage: this.tiebreak.stage,
        revealed: this.tiebreak.stage === "reveal",
        judgments: this.tiebreak.judgments,
        finished: this.tiebreak.finished,
        questions: tbQuestions,
        players: this.tiebreak.contenders.length ? this.tiebreak.contenders : this.leaders().map((p) => p.id),
      },
      winnerId: this.winnerId,
      leaderIds: this.leaders().map((p) => p.id),
      sound: this.sound,
      message: this.message,
      you: pid ? { pid, canBuzz: this.canBuzz(pid) } : null,
    };
  }

  canBuzz(pid: string): boolean {
    const c = this.current;
    if (!c) return false;
    if (c.stage === "modifier_buzz") {
      // Клетка-модификатор: кто первым нажал — того и сюрприз.
      return !c.modifier?.holder;
    }
    if (c.stage !== "open" && c.stage !== "cat_open" && c.stage !== "auction_open") return false;
    if (c.solo) return false;
    if (c.excluded.includes(pid)) return false;
    if (c.answering) return false;
    return true;
  }

  // ---------- модификаторы ----------

  private modKey(r: number, ci: number, qi: number) {
    return `${r}:${ci}:${qi}`;
  }

  /** Раскладывает клетки-модификаторы по раунду (только обычные клетки, без кота и аукциона). */
  dealModifiers(r = this.round) {
    const round = this.pack.rounds[r];
    if (!round || this.modifierCount <= 0) return;
    for (const k of Object.keys(this.modifiers)) {
      if (k.startsWith(`${r}:`)) delete this.modifiers[k];
    }
    const cells: [number, number][] = [];
    round.categories.forEach((cat, ci) => {
      cat.questions.forEach((q, qi) => {
        if (!q.special) cells.push([ci, qi]);
      });
    });
    if (!cells.length) return;
    // перемешиваем клетки и виды
    for (let i = cells.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [cells[i], cells[j]] = [cells[j], cells[i]];
    }
    const kinds = MODIFIER_LIST.map((m) => m.kind);
    for (let i = kinds.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
    }
    const n = Math.min(this.modifierCount, cells.length, kinds.length);
    for (let i = 0; i < n; i++) {
      const [ci, qi] = cells[i];
      this.modifiers[this.modKey(r, ci, qi)] = kinds[i];
    }
  }

  redealModifiers() {
    this.modifiers = {};
    for (let r = 0; r < this.pack.rounds.length; r++) this.dealModifiers(r);
    return null;
  }

  setModifierCount(n: number) {
    const v = Math.max(0, Math.min(8, Math.floor(Number(n) || 0)));
    this.modifierCount = v;
    this.modifiers = {};
    if (this.phase === "lobby" || this.phase === "board") {
      for (let r = 0; r < this.pack.rounds.length; r++) this.dealModifiers(r);
    }
    return null;
  }

  /** Сколько ещё не разыгранных модификаторов осталось в текущем раунде. */
  private remainingModifiers(r = this.round) {
    const out: { ci: number; qi: number; kind: ModifierKind }[] = [];
    for (const key of Object.keys(this.modifiers)) {
      const [rr, ci, qi] = key.split(":").map(Number);
      if (rr !== r) continue;
      if (this.used.has(this.usedKey(ci, qi, rr))) continue;
      out.push({ ci, qi, kind: this.modifiers[key] });
    }
    return out;
  }

  /** Кто-то (или ведущий вручную) нажал на клетке-модификаторе. */
  modifierBuzz(pid: string) {
    const c = this.current;
    if (!c || c.stage !== "modifier_buzz") return "Сейчас не клетка-модификатор";
    if (!this.player(pid)) return "Игрок не найден";
    if (c.modifier?.holder) return "Уже нажали — модификатор разыгран";
    const m = c.modifier!;
    m.holder = pid;
    // Скрываем ценность клетки (это сюрприз, а не вопрос): она не должна светиться как «100».
    c.value = 0;
    const def = m.kind ? MODIFIERS[m.kind] : null;
    if (!def) {
      m.applied = true;
      m.text = "Пустышка — ничего не произошло.";
      c.stage = "modifier_done";
      return null;
    }
    if (def.needsTarget) {
      c.stage = "modifier_choice";
      this.beep("modifier");
      return null;
    }
    this.applyModifier(pid, null);
    return null;
  }

  /** Применяет эффект модификатора (вызывается автоматически или по кнопке ведущего). */
  applyModifier(pid: string, target: string | null) {
    const c = this.current;
    if (!c || !c.modifier) return "Сейчас нет модификатора";
    const m = c.modifier;
    if (m.applied) return "Модификатор уже применён";
    const p = this.player(pid);
    if (!p) return "Игрок не найден";
    const kind = m.kind as ModifierKind;
    const others = this.players.filter((x) => x.id !== pid);
    switch (kind) {
      case "flip": {
        p.score = -p.score;
        m.text = `Плюс на минус: счёт ${p.name} сменил знак (${p.score}).`;
        break;
      }
      case "jackpot": {
        p.score += MOD_JACKPOT;
        m.text = `Джекпот! ${p.name} получает +${MOD_JACKPOT}.`;
        break;
      }
      case "double": {
        p.score *= 2;
        m.text = `Удвоение: счёт ${p.name} стал ${p.score}.`;
        break;
      }
      case "rob": {
        const t = this.player(target);
        if (!t || t.id === pid) return "Выберите, у кого забрать очки";
        t.score -= MOD_STEP;
        p.score += MOD_STEP;
        m.target = t.id;
        m.text = `${p.name} забирает ${MOD_STEP} у ${t.name}.`;
        break;
      }
      case "swap": {
        const t = this.player(target);
        if (!t || t.id === pid) return "Выберите, с кем поменяться счётом";
        const tmp = p.score;
        p.score = t.score;
        t.score = tmp;
        m.target = t.id;
        m.text = `${p.name} и ${t.name} поменялись счётом.`;
        break;
      }
      case "generous": {
        p.score -= MOD_STEP;
        for (const o of others) o.score += MOD_STEP;
        m.text = `Щедрость: ${p.name} теряет ${MOD_STEP}, остальные получают по ${MOD_STEP}.`;
        break;
      }
      case "hint": {
        this.hints[pid] = (this.hints[pid] ?? 0) + 1;
        m.text = `Подсказка: у ${p.name} появился жетон подсказки.`;
        break;
      }
      default: {
        m.text = "Пустышка — ничего не произошло.";
      }
    }
    m.applied = true;
    c.stage = "modifier_done";
    this.beep(kind === "dummy" ? "dummy" : "modifier");
    return null;
  }

  /** Закрыть клетку-модификатор и вернуться к табло. */
  modifierClose() {
    const c = this.current;
    if (!c || !c.modifier) return "Нет модификатора";
    if (c.stage !== "modifier_done") return "Сначала разыграйте модификатор";
    c.stage = "done";
    c.revealed = true;
    this.used.add(this.usedKey(c.ci, c.qi));
    this.timer = { endsAt: null, duration: 0 };
    return null;
  }

  /** Ведущий сам выдаёт модификатор нужному игроку (когда игроки не жмут кнопку). */
  modifierGive(pid: string) {
    const c = this.current;
    if (!c || c.stage !== "modifier_buzz") return "Сейчас не клетка-модификатор";
    return this.modifierBuzz(pid);
  }

  /** Жетон подсказки: ведущий списывает его, когда подсказал. */
  useHint(pid: string) {
    if (!this.hints[pid]) return "У игрока нет жетона подсказки";
    this.hints[pid] -= 1;
    return null;
  }

  // ---------- timer ----------

  startTimer(seconds: number) {
    this.timer = { endsAt: Date.now() + seconds * 1000, duration: seconds };
    this.beep("timer");
  }

  stopTimer() {
    this.timer = { endsAt: null, duration: 0 };
    this.beep("timer-stop");
  }

  // ---------- lobby ----------

  setPack(packId: string) {
    if (this.phase !== "lobby") return "Пак можно менять только до начала игры";
    const p = this.packs.find((x) => x.id === packId);
    if (!p) return "Пак не найден";
    this.pack = p.pack;
    return null;
  }

  addPlayer() {
    if (this.phase !== "lobby") return "Игроков можно менять только до начала игры";
    if (this.players.length >= 6) return "Максимум 6 игроков";
    this.players.push({ id: uid(), name: `Игрок ${this.players.length + 1}`, score: 0 });
    return null;
  }

  removePlayer(pid: string) {
    if (this.phase !== "lobby") return "Игроков можно менять только до начала игры";
    if (this.players.length <= 1) return "Нужен хотя бы один игрок";
    this.players = this.players.filter((p) => p.id !== pid);
    return null;
  }

  renamePlayer(pid: string, name: string) {
    const p = this.player(pid);
    if (!p) return "Игрок не найден";
    const n = String(name ?? "").trim().slice(0, 24);
    if (!n) return "Имя не может быть пустым";
    p.name = n;
    return null;
  }

  startGame() {
    if (this.phase !== "lobby") return "Игра уже идёт";
    if (this.players.length < 1) return "Нужен хотя бы один игрок";
    this.players.forEach((p) => (p.score = 0));
    this.phase = "board";
    this.round = 0;
    this.used = new Set();
    this.current = null;
    this.hints = {};
    this.modifiers = {};
    for (let r = 0; r < this.pack.rounds.length; r++) this.dealModifiers(r);
    // Начинает игрок за центральным столом.
    this.picker = this.players[Math.min(1, this.players.length - 1)].id;
    this.beep("start");
    return null;
  }

  backToLobby() {
    this.phase = "lobby";
    this.current = null;
    this.used = new Set();
    this.round = 0;
    this.players.forEach((p) => (p.score = 0));
    this.winnerId = null;
    return null;
  }

  // ---------- board ----------

  selectCell(ci: number, qi: number) {
    if (this.phase !== "board") return "Сейчас не этап доски";
    if (this.current) return "Сначала завершите текущий вопрос";
    const q = this.q(ci, qi);
    if (!q) return "Вопроса нет";
    const key = this.key(ci, qi);
    if (this.used.has(this.usedKey(ci, qi))) return "Этот вопрос уже сыгран";
    let stage: QuestionStage = "hidden";
    if (q.special === "cat") stage = "cat_give";
    else if (q.special === "auction") stage = "auction_bid";
    // Клетка-модификатор: вопроса нет, сюрприз тому, кто первым нажмёт кнопку.
    const modKind = this.modifiers[this.modKey(this.round, ci, qi)] ?? null;
    let modifier: ModifierState | null = null;
    if (stage === "hidden" && modKind) {
      stage = "modifier_buzz";
      modifier = { kind: modKind, holder: null, target: null, applied: false, text: "" };
    }
    this.current = {
      key,
      ci,
      qi,
      value: q.value,
      stage,
      solo: stage !== "hidden" && stage !== "modifier_buzz",
      answering: null,
      excluded: [],
      buzzes: [],
      holder: null,
      bids: {},
      auctionWinner: null,
      auctionBid: null,
      revealed: false,
      outcome: null,
      modifier,
    };
    this.beep(stage === "hidden" ? "select" : stage === "cat_give" ? "cat" : stage === "auction_bid" ? "auction" : "modifier");
    return null;
  }

  showQuestion() {
    const c = this.current;
    if (!c) return "Нет текущего вопроса";
    if (c.stage !== "hidden") return "Вопрос уже открыт";
    c.stage = "open";
    this.beep("show");
    return null;
  }

  buzz(pid: string) {
    const c = this.current;
    if (!c) return "Нет вопроса";
    if (c.stage === "modifier_buzz") return this.modifierBuzz(pid);
    if (!this.canBuzz(pid)) return "Сейчас нельзя нажать кнопку";
    if (c.buzzes.some((b) => b.pid === pid)) return "Вы уже нажимали";
    c.buzzes.push({ pid, t: Date.now() });
    c.answering = pid;
    c.stage = "answering";
    this.beep("buzz", pid);
    return null;
  }

  /** Сбросить нажатия кнопки: игроки могут нажать заново. */
  buzzReset() {
    const c = this.current;
    if (!c) return "Нет вопроса";
    if (c.stage !== "answering" && c.stage !== "open" && c.stage !== "cat_open" && c.stage !== "auction_open") {
      return "Сейчас нечего сбрасывать";
    }
    c.buzzes = [];
    c.answering = null;
    if (!c.solo) c.stage = "open";
    return null;
  }

  /** Выбор цели для модификатора «Забери» / «Обмен». */
  modifierTarget(pid: string) {
    const c = this.current;
    if (!c || c.stage !== "modifier_choice" || !c.modifier) return "Сейчас не выбор цели";
    const holder = c.modifier.holder;
    if (!holder) return "Сначала разыграйте модификатор";
    if (pid === holder || !this.player(pid)) return "Выберите другого игрока";
    return this.applyModifier(holder, pid);
  }

  /** Пропустить/закрыть модификатор без эффекта (игроки не нажали). */
  modifierSkip() {
    const c = this.current;
    if (!c || !c.modifier) return "Нет модификатора";
    c.modifier.applied = true;
    c.modifier.text = c.modifier.kind && !c.modifier.holder
      ? "Модификатор сгорел — никто не нажал кнопку."
      : c.modifier.text || "Модификатор пропущен.";
    c.stage = "modifier_done";
    return null;
  }

  /** Ведущий сам назначает отвечающего (кто-то мог не успеть нажать, или интерфейс подвис). */
  assignAnswer(pid: string) {
    const c = this.current;
    if (!c) return "Нет вопроса";
    if (!this.player(pid)) return "Игрок не найден";
    if (c.stage === "modifier_buzz") return this.modifierBuzz(pid);
    if (c.stage === "modifier_choice") return "Сначала выберите, у кого забрать / с кем поменяться";
    if (c.stage === "modifier_done") return "Модификатор уже разыгран";
    if (c.stage === "done") return "Вопрос уже завершён";
    if (c.stage === "hidden") return "Сначала покажите вопрос";
    if (c.excluded.includes(pid)) {
      // ведущий может вернуть игрока в игру
      c.excluded = c.excluded.filter((x) => x !== pid);
    }
    if (!c.buzzes.some((b) => b.pid === pid)) c.buzzes.push({ pid, t: Date.now() });
    c.answering = pid;
    c.stage = "answering";
    this.beep("buzz", pid);
    return null;
  }

  judge(correct: boolean) {
    const c = this.current;
    if (!c) return "Нет вопроса";
    if (!c.answering) return "Некому засчитывать ответ";
    const pid = c.answering;
    const delta = correct ? c.value : -c.value;
    this.addScore(pid, delta);
    c.outcome = { pid, correct, delta };
    if (!correct) {
      c.excluded.push(pid);
      c.answering = null;
      const remaining = this.players.filter((p) => !c.excluded.includes(p.id));
      if (!c.solo && remaining.length > 0) {
        // Право ответа переходит соперникам.
        c.stage = "open";
        c.buzzes = [];
        this.beep("wrong");
        return null;
      }
      this.finishQuestion();
      this.beep("wrong");
      return null;
    }
    if (c.solo) {
      c.holder = c.holder ?? pid;
      if (c.auctionWinner) this.picker = c.auctionWinner;
      else this.picker = c.holder;
    } else {
      this.picker = pid;
    }
    c.answering = null;
    this.finishQuestion();
    this.beep("correct");
    return null;
  }

  /** Никто не ответил — показываем ответ, выбор вопроса остаётся у того же игрока. */
  nobody() {
    const c = this.current;
    if (!c) return "Нет вопроса";
    if (c.stage === "done") return "Вопрос уже завершён";
    this.finishQuestion();
    this.beep("timeout");
    return null;
  }

  finishQuestion() {
    const c = this.current;
    if (!c) return;
    c.stage = "done";
    c.revealed = true;
    c.answering = null;
    this.used.add(this.usedKey(c.ci, c.qi));
    this.timer = { endsAt: null, duration: 0 };
  }

  nextQuestion() {
    if (!this.current) return "Нет вопроса";
    // Если это была клетка-модификатор — помечаем её сыгранной (иначе её можно открыть снова).
    if (this.current.modifier && !this.used.has(this.usedKey(this.current.ci, this.current.qi))) {
      this.used.add(this.usedKey(this.current.ci, this.current.qi));
    }
    this.current = null;
    this.timer = { endsAt: null, duration: 0 };
    if (this.allUsed()) {
      this.message =
        this.round + 1 < this.pack.rounds.length
          ? "Раунд окончен! Нажмите «Следующий раунд»."
          : "Раунд окончен! Можно переходить к финалу.";
    }
    return null;
  }

  nextRound() {
    if (this.phase !== "board") return "Сейчас не этап доски";
    if (this.current) return "Сначала завершите вопрос";
    if (this.round + 1 >= this.pack.rounds.length) return "Раундов больше нет";
    this.round += 1;
    this.current = null;
    this.timer = { endsAt: null, duration: 0 };
    this.picker = this.lowestPlayerId();
    this.message = "";
    this.beep("round");
    return null;
  }

  // ---------- кот в мешке ----------

  catGive(pid: string) {
    const c = this.current;
    if (!c || c.stage !== "cat_give") return "Сейчас не «Кот в мешке»";
    if (!this.player(pid)) return "Игрок не найден";
    if (pid === this.picker) return "Нельзя отдать коту тому, кто его выбрал";
    c.holder = pid;
    c.stage = "cat_value";
    return null;
  }

  catValue(which: "min" | "max") {
    const c = this.current;
    if (!c || c.stage !== "cat_value") return "Сейчас не выбор стоимости";
    const vals = this.roundValues();
    const v = which === "min" ? Math.min(...vals) : Math.max(...vals);
    c.value = v;
    c.stage = "cat_open";
    c.answering = c.holder;
    c.revealed = false;
    this.beep("show");
    return null;
  }

  /** Ведущий задаёт стоимость кота вручную (например, если получивший не может выбрать). */
  catValueCustom(amount: number) {
    const c = this.current;
    if (!c || c.stage !== "cat_value") return "Сейчас не выбор стоимости";
    const v = Math.max(0, Math.floor(Number(amount) || 0));
    if (!v) return "Укажите стоимость больше нуля";
    c.value = v;
    c.stage = "cat_open";
    c.answering = c.holder;
    c.revealed = false;
    this.beep("show");
    return null;
  }

  // ---------- аукцион ----------

  auctionBid(pid: string, amount: number) {
    const c = this.current;
    if (!c || c.stage !== "auction_bid") return "Сейчас не аукцион";
    if (!this.player(pid)) return "Игрок не найден";
    const v = Math.max(0, Math.floor(Number(amount) || 0));
    c.bids[pid] = v;
    return null;
  }

  auctionResolve(pid: string, bid: number) {
    const c = this.current;
    if (!c || c.stage !== "auction_bid") return "Сейчас не аукцион";
    if (!this.player(pid)) return "Игрок не найден";
    const amount = Math.max(0, Math.floor(Number(bid) || 0));
    c.auctionWinner = pid;
    c.auctionBid = amount;
    if (amount > 0) c.value = amount;
    c.answering = pid;
    c.holder = pid;
    c.stage = "auction_open";
    this.beep("show");
    return null;
  }

  auctionAuto() {
    const c = this.current;
    if (!c || c.stage !== "auction_bid") return "Сейчас не аукцион";
    const entries = Object.entries(c.bids).filter(([, v]) => v > 0);
    if (!entries.length) return "Ставок пока нет";
    entries.sort((a, b) => b[1] - a[1]);
    const [pid, bid] = entries[0];
    return this.auctionResolve(pid, bid);
  }

  // ---------- финал ----------

  startFinal() {
    if (this.phase === "lobby") return "Сначала начните игру";
    if (this.phase === "final") return "Финал уже идёт";
    this.current = null;
    this.timer = { endsAt: null, duration: 0 };
    this.phase = "final";
    this.message = "";
    const topics = this.pack.final?.topics ?? [];
    const eligible = this.players.filter((p) => p.score > 0);
    const order = [...eligible].sort((a, b) => a.score - b.score).map((p) => p.id);
    this.final = {
      stage: "topics",
      remaining: topics.map((_, i) => i),
      order,
      turn: 0,
      eligible: eligible.map((p) => p.id),
      stakes: {},
      chosen: null,
      revealed: false,
      judgments: {},
    };
    if (topics.length <= 1 || eligible.length === 0) {
      this.final.stage = "stakes";
      if (topics.length === 1) this.final.chosen = 0;
      if (eligible.length === 0) {
        this.message = "В финал никто не вышел: у всех игроков не больше нуля очков.";
      }
    }
    this.beep("final");
    return null;
  }

  removeTopic(index: number) {
    const f = this.final;
    if (this.phase !== "final" || f.stage !== "topics") return "Сейчас не выбор темы финала";
    if (!f.remaining.includes(index)) return "Этой темы уже нет";
    if (f.remaining.length <= 1) return "Осталась одна тема";
    f.remaining = f.remaining.filter((i) => i !== index);
    f.turn += 1;
    if (f.remaining.length === 1) {
      f.chosen = f.remaining[0];
      f.stage = "stakes";
      this.beep("select");
    }
    return null;
  }

  finalStake(pid: string, amount: number) {
    const f = this.final;
    if (this.phase !== "final" || f.stage !== "stakes") return "Сейчас не этап ставок";
    if (!f.eligible.includes(pid)) return "Этот игрок не в финале";
    const p = this.player(pid);
    if (!p) return "Игрок не найден";
    const max = Math.max(0, p.score);
    const v = Math.min(max, Math.max(0, Math.floor(Number(amount) || 0)));
    f.stakes[pid] = v;
    return null;
  }

  finalAllIn(pid: string) {
    const p = this.player(pid);
    if (!p) return "Игрок не найден";
    return this.finalStake(pid, p.score);
  }

  finalQuestion() {
    const f = this.final;
    if (this.phase !== "final" || f.stage !== "stakes") return "Сначала сделайте ставки";
    if (f.remaining.length !== 1) return "Нужно оставить одну тему";
    f.chosen = f.remaining[0];
    f.stage = "question";
    f.judgments = {};
    for (const pid of f.eligible) f.judgments[pid] = null;
    this.startTimer(30);
    this.beep("final-question");
    return null;
  }

  finalReveal() {
    const f = this.final;
    if (this.phase !== "final" || f.stage !== "question") return "Сейчас не этап вопроса";
    f.stage = "reveal";
    f.revealed = true;
    this.timer = { endsAt: null, duration: 0 };
    this.beep("reveal");
    return null;
  }

  finalJudge(pid: string, correct: boolean) {
    const f = this.final;
    if (this.phase !== "final" || f.stage !== "reveal") return "Сначала откройте ответ";
    if (!f.eligible.includes(pid)) return "Этот игрок не в финале";
    if (f.judgments[pid] === true || f.judgments[pid] === false) return "Ответ уже оценён";
    const stake = f.stakes[pid] ?? 0;
    this.addScore(pid, correct ? stake : -stake);
    f.judgments[pid] = correct;
    this.beep(correct ? "correct" : "wrong");
    return null;
  }

  /** Завершает финал: итоги или перестрелка. */
  finishFinal() {
    const f = this.final;
    if (this.phase !== "final") return "Сейчас не финал";
    if (f.eligible.length === 0) {
      // В финал никто не вышел — победитель по большему счёту.
      const top = [...this.players].sort((a, b) => b.score - a.score);
      this.winnerId = top[0]?.id ?? null;
      this.phase = "results";
      this.beep("win");
      return null;
    }
    const leaders = this.leaders();
    if (leaders.length > 1) {
      this.startTiebreak();
      return null;
    }
    this.winnerId = leaders[0]?.id ?? null;
    this.phase = "results";
    this.beep("win");
    return null;
  }

  // ---------- перестрелка ----------

  startTiebreak() {
    this.phase = "tiebreak";
    const contenders = this.leaders().map((p) => p.id);
    this.tiebreak = { index: 0, stage: "hidden", judgments: {}, finished: false, contenders };
    this.message = "";
    for (const pid of contenders) this.tiebreak.judgments[pid] = null;
    this.beep("tiebreak");
    return null;
  }

  /** Открывает вопрос перестрелки (без ответа!). */
  tiebreakReveal() {
    const tb = this.tiebreak;
    if (this.phase !== "tiebreak") return "Сейчас не перестрелка";
    const questions = this.pack.tiebreak ?? [];
    if (tb.index >= questions.length) return "Вопросы перестрелки закончились";
    if (tb.stage !== "hidden") return "Вопрос уже открыт";
    tb.stage = "question";
    this.beep("show");
    return null;
  }

  /** Показывает правильный ответ перестрелки (игроки уже ответили вслух). */
  tiebreakAnswer() {
    const tb = this.tiebreak;
    if (this.phase !== "tiebreak") return "Сейчас не перестрелка";
    if (tb.stage !== "question") return "Сначала откройте вопрос";
    tb.stage = "reveal";
    this.beep("reveal");
    return null;
  }

  tiebreakJudge(pid: string, correct: boolean) {
    const tb = this.tiebreak;
    if (this.phase !== "tiebreak") return "Сейчас не перестрелка";
    const questions = this.pack.tiebreak ?? [];
    const q = questions[tb.index];
    if (!q) return "Вопроса нет";
    if (tb.stage !== "reveal") return "Сначала покажите правильный ответ";
    if (tb.judgments[pid] === true || tb.judgments[pid] === false) return "Ответ уже оценён";
    this.addScore(pid, correct ? q.value : -q.value);
    tb.judgments[pid] = correct;
    this.beep(correct ? "correct" : "wrong");
    return null;
  }

  tiebreakNext() {
    const tb = this.tiebreak;
    if (this.phase !== "tiebreak") return "Сейчас не перестрелка";
    const pool = tb.contenders.length ? tb.contenders : this.players.map((p) => p.id);
    const leaders = this.leaders(pool);
    if (leaders.length === 1) {
      this.winnerId = leaders[0].id;
      this.phase = "results";
      this.beep("win");
      return null;
    }
    tb.contenders = leaders.map((p) => p.id);
    const questions = this.pack.tiebreak ?? [];
    if (tb.index + 1 >= questions.length) {
      tb.finished = true;
      return "Вопросы перестрелки закончились, а равенство сохранилось";
    }
    tb.index += 1;
    tb.stage = "hidden";
    tb.judgments = {};
    for (const pid of tb.contenders) tb.judgments[pid] = null;
    return null;
  }

  /** Подводит итог перестрелки: если лидер один — переходим к результатам. */
  finishTiebreak() {
    const tb = this.tiebreak;
    const pool = tb.contenders.length ? tb.contenders : this.players.map((p) => p.id);
    const leaders = this.leaders(pool);
    if (leaders.length === 1) {
      this.winnerId = leaders[0].id;
      this.phase = "results";
      this.beep("win");
      return null;
    }
    return "Победитель пока не определён — продолжайте перестрелку";
  }

  // ---------- роутер действий ----------

  apply(action: Action): string | null {
    switch (action.type) {
      case "setPack":
        return this.setPack(String(action.packId ?? ""));
      case "addPlayer":
        return this.addPlayer();
      case "removePlayer":
        return this.removePlayer(String(action.pid ?? ""));
      case "renamePlayer":
        return this.renamePlayer(String(action.pid ?? ""), String(action.name ?? ""));
      case "startGame":
        return this.startGame();
      case "backToLobby":
        return this.backToLobby();
      case "selectCell":
        return this.selectCell(Number(action.ci), Number(action.qi));
      case "showQuestion":
        return this.showQuestion();
      case "buzz":
        return this.buzz(String(action.pid ?? ""));
      case "correct":
        return this.judge(true);
      case "wrong":
        return this.judge(false);
      case "nobody":
        return this.nobody();
      case "nextQuestion":
        return this.nextQuestion();
      case "nextRound":
        return this.nextRound();
      case "catGive":
        return this.catGive(String(action.pid ?? ""));
      case "catValue":
        return this.catValue(action.value === "max" ? "max" : "min");
      case "catValueCustom":
        return this.catValueCustom(Number(action.amount ?? 0));
      case "auctionBid":
        return this.auctionBid(String(action.pid ?? ""), Number(action.amount ?? 0));
      case "auctionResolve":
        return this.auctionResolve(String(action.pid ?? ""), Number(action.bid ?? this.current?.value ?? 0));
      case "auctionAuto":
        return this.auctionAuto();
      case "startTimer":
        this.startTimer(Math.max(1, Math.min(600, Number(action.seconds ?? 30))));
        return null;
      case "stopTimer":
        this.stopTimer();
        return null;
      case "startFinal":
        return this.startFinal();
      case "removeTopic":
        return this.removeTopic(Number(action.index));
      case "finalStake":
        return this.finalStake(String(action.pid ?? ""), Number(action.amount ?? 0));
      case "finalAllIn":
        return this.finalAllIn(String(action.pid ?? ""));
      case "finalQuestion":
        return this.finalQuestion();
      case "finalReveal":
        return this.finalReveal();
      case "finalJudge":
        return this.finalJudge(String(action.pid ?? ""), !!action.correct);
      case "finishFinal":
        return this.finishFinal();
      case "tiebreakReveal":
        return this.tiebreakReveal();
      case "tiebreakJudge":
        return this.tiebreakJudge(String(action.pid ?? ""), !!action.correct);
      case "tiebreakNext":
        return this.tiebreakNext();
      case "finishTiebreak":
        return this.finishTiebreak();
      case "assignAnswer":
        return this.assignAnswer(String(action.pid ?? ""));
      case "buzzReset":
        return this.buzzReset();
      case "setScore":
        return this.setScore(String(action.pid ?? ""), Number(action.score ?? 0));
      case "addPoints":
        return this.addPoints(String(action.pid ?? ""), Number(action.delta ?? 0));
      case "setPicker":
        return this.setPicker(String(action.pid ?? ""));
      case "setModifierCount":
        return this.setModifierCount(Number(action.count ?? 0));
      case "redealModifiers":
        return this.redealModifiers();
      case "modifierBuzz":
        return this.modifierBuzz(String(action.pid ?? ""));
      case "modifierGive":
        return this.modifierGive(String(action.pid ?? ""));
      case "modifierTarget":
        return this.modifierTarget(String(action.pid ?? ""));
      case "modifierApply":
        return this.applyModifier(String(action.pid ?? ""), action.target ? String(action.target) : null);
      case "modifierSkip":
        return this.modifierSkip();
      case "modifierClose":
        return this.modifierClose();
      case "useHint":
        return this.useHint(String(action.pid ?? ""));
      case "tiebreakAnswer":
        return this.tiebreakAnswer();
      case "clearMessage":
        this.message = "";
        return null;
      default:
        return `Неизвестное действие: ${action.type}`;
    }
  }
}
