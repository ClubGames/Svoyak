/**
 * Формат пака вопросов, загрузка и валидация.
 * Пак — это JSON-файл с раундами, финалом и перестрелкой.
 */

export type SpecialKind = "none" | "cat" | "auction";

export interface Question {
  value: number;
  text: string;
  answer: string;
  image?: string;
  special?: "cat" | "auction";
  /** Тема вопроса для «Кота в мешке» (не раскрывает сам вопрос). */
  catTheme?: string;
}

export interface Category {
  name: string;
  questions: Question[];
}

export interface Round {
  title?: string;
  values?: number[];
  categories: Category[];
}

export interface FinalTopic {
  name: string;
  text?: string;
  answer?: string;
}

export interface Pack {
  id?: string;
  title?: string;
  description?: string;
  rounds: Round[];
  final?: { topics: FinalTopic[] };
  tiebreak?: Question[];
}

function fail(msg: string): never {
  throw new Error(msg);
}

function asQuestion(raw: any, where: string): Question {
  if (!raw || typeof raw !== "object") fail(`${where}: вопрос должен быть объектом`);
  const value = Number(raw.value);
  if (!Number.isFinite(value) || value <= 0) fail(`${where}: некорректная стоимость вопроса`);
  if (typeof raw.text !== "string" || !raw.text.trim()) fail(`${where}: пустой текст вопроса`);
  if (typeof raw.answer !== "string" || !raw.answer.trim()) fail(`${where}: пустой ответ`);
  const special = raw.special === "cat" || raw.special === "auction" ? raw.special : undefined;
  const q: Question = {
    value,
    text: raw.text.trim(),
    answer: raw.answer.trim(),
    special,
  };
  if (typeof raw.image === "string" && raw.image.trim()) q.image = raw.image.trim();
  if (typeof raw.catTheme === "string" && raw.catTheme.trim()) q.catTheme = raw.catTheme.trim();
  return q;
}

/** Проверяет пак и возвращает нормализованную копию. */
export function validatePack(raw: any): Pack {
  if (!raw || typeof raw !== "object") fail("Пак должен быть JSON-объектом");
  const roundsRaw = raw.rounds;
  if (!Array.isArray(roundsRaw) || roundsRaw.length === 0) fail("В паке нет раундов (rounds)");
  const rounds: Round[] = roundsRaw.slice(0, 5).map((r: any, ri: number) => {
    if (!r || !Array.isArray(r.categories) || r.categories.length === 0) {
      fail(`Раунд ${ri + 1}: нет категорий`);
    }
    const categories: Category[] = r.categories.slice(0, 10).map((c: any, ci: number) => {
      if (!c || typeof c.name !== "string" || !c.name.trim()) fail(`Раунд ${ri + 1}, тема ${ci + 1}: нет названия`);
      if (!Array.isArray(c.questions) || c.questions.length === 0) {
        fail(`Раунд ${ri + 1}, тема «${c.name}»: нет вопросов`);
      }
      const questions = c.questions.slice(0, 8).map((q: any, qi: number) =>
        asQuestion(q, `Раунд ${ri + 1}, тема «${c.name}», вопрос ${qi + 1}`),
      );
      return { name: c.name.trim(), questions };
    });
    const round: Round = { categories };
    if (typeof r.title === "string" && r.title.trim()) round.title = r.title.trim();
    if (Array.isArray(r.values)) round.values = r.values.map(Number).filter((n: number) => Number.isFinite(n));
    return round;
  });

  const pack: Pack = { rounds };
  if (typeof raw.id === "string") pack.id = raw.id;
  if (typeof raw.title === "string" && raw.title.trim()) pack.title = raw.title.trim();
  if (typeof raw.description === "string" && raw.description.trim()) pack.description = raw.description.trim();

  if (raw.final && Array.isArray(raw.final.topics) && raw.final.topics.length > 0) {
    const topics: FinalTopic[] = raw.final.topics.slice(0, 12).map((t: any) => {
      if (typeof t === "string") return { name: t.trim() };
      if (!t || typeof t.name !== "string") fail("Финал: у темы нет названия");
      const topic: FinalTopic = { name: t.name.trim() };
      if (typeof t.text === "string" && t.text.trim()) topic.text = t.text.trim();
      if (typeof t.answer === "string" && t.answer.trim()) topic.answer = t.answer.trim();
      return topic;
    });
    pack.final = { topics };
  }

  if (Array.isArray(raw.tiebreak) && raw.tiebreak.length > 0) {
    pack.tiebreak = raw.tiebreak.slice(0, 8).map((q: any, i: number) => asQuestion(q, `Перестрелка, вопрос ${i + 1}`));
  }

  return pack;
}
