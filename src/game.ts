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
  | "done";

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
  revealed: boolean;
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
  tiebreak: TiebreakState = { index: 0, revealed: false, judgments: {}, finished: false, contenders: [] };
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
  usedKey(ci: number, qi: number) {
    return `${ci}:${qi}`;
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
        if (!this.used.has(this.usedKey(ci, qi))) return false;
      }
    }
    return true;
  }

  lowestPlayerId(): string | null {
    if (!this.players.length) return null;
    const sorted = [...this.players].sort((a, b) => a.score - b.score);
    return sorted[0].id;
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

    const tbQuestions = (this.pack.tiebreak ?? []).map((t) => ({
      value: t.value,
      text: t.text,
      answer: this.tiebreak.revealed || isHost ? t.answer : null,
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
            used: this.used.has(this.usedKey(ci, qi)),
            special: qq.special ?? null,
          })),
        })) ?? [],
      players: this.players.map((p) => ({ id: p.id, name: p.name, score: p.score })),
      picker: this.picker,
      current: cur,
      allUsed: this.allUsed(),
      timer: this.timer,
      final: finalOut,
      finalTopics:
        this.pack.final && (this.phase === "final" || this.phase === "tiebreak" || this.phase === "results")
          ? this.pack.final.topics.map((t, i) => ({ index: i, name: t.name }))
          : null,
      tiebreak: {
        index: this.tiebreak.index,
        revealed: this.tiebreak.revealed || isHost,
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
    if (c.stage !== "open" && c.stage !== "cat_open" && c.stage !== "auction_open") return false;
    if (c.solo) return false;
    if (c.excluded.includes(pid)) return false;
    if (c.answering) return false;
    return true;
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
    this.current = {
      key,
      ci,
      qi,
      value: q.value,
      stage,
      solo: stage !== "hidden",
      answering: null,
      excluded: [],
      buzzes: [],
      holder: null,
      bids: {},
      auctionWinner: null,
      auctionBid: null,
      revealed: false,
      outcome: null,
    };
    this.beep(stage === "hidden" ? "select" : stage === "cat_give" ? "cat" : "auction");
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
    if (!this.canBuzz(pid)) return "Сейчас нельзя нажать кнопку";
    if (c.buzzes.some((b) => b.pid === pid)) return "Вы уже нажимали";
    c.buzzes.push({ pid, t: Date.now() });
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
    this.tiebreak = { index: 0, revealed: false, judgments: {}, finished: false, contenders };
    this.message = "";
    for (const pid of contenders) this.tiebreak.judgments[pid] = null;
    this.beep("tiebreak");
    return null;
  }

  tiebreakReveal() {
    const tb = this.tiebreak;
    if (this.phase !== "tiebreak") return "Сейчас не перестрелка";
    const questions = this.pack.tiebreak ?? [];
    if (tb.index >= questions.length) return "Вопросы перестрелки закончились";
    if (tb.revealed) return "Вопрос уже открыт";
    tb.revealed = true;
    this.beep("show");
    return null;
  }

  tiebreakJudge(pid: string, correct: boolean) {
    const tb = this.tiebreak;
    if (this.phase !== "tiebreak") return "Сейчас не перестрелка";
    const questions = this.pack.tiebreak ?? [];
    const q = questions[tb.index];
    if (!q) return "Вопроса нет";
    if (!tb.revealed) return "Сначала откройте вопрос";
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
    tb.revealed = false;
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
      case "clearMessage":
        this.message = "";
        return null;
      default:
        return `Неизвестное действие: ${action.type}`;
    }
  }
}
