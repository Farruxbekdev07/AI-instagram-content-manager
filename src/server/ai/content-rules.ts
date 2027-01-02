import { detectLanguage } from "@/features/drafts/sections";
import type { Criterion, CriterionId } from "@/features/quality/report";
import type { EvaluationContext, Evaluator } from "./evaluation";
import type { Language } from "./prompts/registry";

/**
 * Quality by fixed rules: free, instant, and the same answer every time. It can
 * see form (length, a clear request, repeated phrases, words of the idea), not
 * taste or truth, and the screen says so.
 */

export type Content = { hook: string; body: string; callToAction: string; hashtags: string[] };
export type Series = { title: string; logline: string; characters: { name: string }[]; episodes: { title: string; summary: string }[] };
export type Episode = { scenes: { narration: string; visual: string; durationSeconds: number; characterNames: string[] }[]; caption: string; hashtags: string[] };

/** Said twice on purpose, for emphasis. */
const EMPHASIS = /^(juda|очень|very)$/;
const list = (words: string) => new Set(words.split(" "));
/** Words are compared in lower case, and Uzbek in Latin letters, so these lists need one spelling. `attention` and `actions` are word beginnings. */
const RULES: Record<Language, { sentence: number; common: Set<string>; slowOpening: RegExp; attention: string[]; you: RegExp; actions: string[] }> = {
  uz: {
    sentence: 16,
    common: list("va bu bilan uchun ham yoki lekin ammo bir har juda kerak emas bor yo'q shu u men biz siz ular nima qanday qachon agar esa deb edi kabi faqat hamma barcha keyin oldin orqali haqida o'z eng ko'p kam yana endi bugun"),
    slowOpening: /^(assalomu?|salom|hammaga salom|bugun (biz|men|sizlar)|(bu|ushbu) (video|post|reels)\p{L}*|men sizga|bir bor ekan|qadim zamonda)(?!\p{L})/u,
    attention: ["nega", "nima", "qanday", "qachon", "xato", "sir", "hech", "faqat", "to'xta", "bilasiz", "tasavvur", "aslida", "haqiqat", "birdan", "kutilmagan"],
    you: /^(siz\p{L}*|sen(i|ing|ga|da|dan)?|\p{L}+(ingiz|asiz|ysiz)(ni|ning|ga|da|dan)?)$/u,
    actions: ["saqla", "yozing", "yozib", "izoh", "fikr", "obuna", "ulash", "kuzat", "bosing", "sinab", "yubor", "belgila", "buyurtma", "qo'shil", "oching", "qoldir", "murojaat", "boshla", "ko'ring", "ayting", "tomosha", "qo'ng'iroq", "yozil", "o'qing"],
  },
  ru: {
    sentence: 18,
    common: list("и в на с не что это как для по из но или а то так же он она они мы вы ты я его её их все всё если когда чтобы только уже ещё очень быть есть был была было может можно нужно после перед через который которые сегодня ее еще"),
    slowOpening: /^(всем привет|привет|здравствуй(те)?|добрый день|сегодня (мы|я|хочу)|в этом (видео|посте|ролике)|я хочу рассказать|жил[аи]?[- ]был[аи]?)(?!\p{L})/u,
    attention: ["почему", "как", "что", "ошибк", "секрет", "никогда", "никто", "только", "стоп", "хватит", "представь", "правда", "вдруг", "неожидан"],
    you: /^(вы|вас|вам|вами|ваш\p{L}*|ты|тебя|тебе|тво(й|я|ё|е|и|его|ей|ему|их|им))$/u,
    actions: ["сохран", "подпи", "напиш", "пиши", "коммент", "подел", "отправ", "жми", "нажм", "перейд", "переход", "попробу", "ставь", "смотри", "закаж", "расскаж", "остав", "отмет", "узнай", "начн", "присоедин", "запиш", "звони", "позвон", "куп", "чита", "выбер"],
  },
  en: {
    sentence: 20,
    common: list("the a an and or but of to in on for with is are was were be it its this that these those as at by from you your we our they their he she not no so if when then than can will just more most very about into have has had do does today"),
    slowOpening: /^(hi|hello|hey (guys|everyone)|welcome|today (we|i)|in this (video|post|reel)|i want to (tell|talk)|once upon a time)(?!\p{L})/u,
    attention: ["why", "how", "what", "mistake", "secret", "never", "nobody", "stop", "only", "imagine", "truth", "actually", "wrong", "suddenly"],
    you: /^(you(r|rs|rself)?|you'\p{L}+)$/u,
    actions: ["save", "follow", "comment", "share", "send", "tag", "try", "click", "tap", "watch", "tell", "write", "visit", "order", "join", "subscribe", "start", "download", "dm", "reply", "leave", "check", "book", "call", "buy", "sign", "read", "learn"],
  },
};
/** In the titles the app gives to unnamed episodes; they say nothing about the subject. */
const GENERIC_WORDS = list("qism эпизод серия episode part");
const GENERIC_TAGS = list("love instagood instagram insta reels reel viral fyp foryou trend trending explore explorepage follow like likes photooftheday trendda tavsiya рекомендации реки рек тренд инстаграм рилс врек");
const CYRILLIC_UZBEK: Record<string, string> = { а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "j", з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "x", ц: "ts", ч: "ch", ш: "sh", ъ: "'", ь: "", э: "e", ю: "yu", я: "ya", ў: "o'", қ: "q", ғ: "g'", ҳ: "h" };

/** Lower case, one apostrophe, ё as е, and Uzbek in Latin letters. */
function plain(text: string, language: Language): string {
  const lower = text.normalize("NFC").toLowerCase().replace(/[ʻʼ‘’`´]/g, "'");
  return language === "uz" ? lower.replace(/[а-яёўқғҳ]/g, (letter) => CYRILLIC_UZBEK[letter] ?? letter) : lower.replace(/ё/g, "е");
}
const wordsOf = (text: string, language: Language): string[] => plain(text, language).match(/[\p{L}\p{M}\p{N}]+(?:['-][\p{L}\p{M}\p{N}]+)*/gu) ?? [];
const sentencesOf = (text: string) => text.split(/(?<![.!?…])[.!?…]+(?:\s|$)|\n+/).map((sentence) => sentence.trim()).filter(Boolean);
const startsWithAny = (words: string[], beginnings: string[]) => words.some((word) => beginnings.some((beginning) => word.startsWith(beginning)));
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;
const quote = (words: string[]) => words.map((word) => `“${word.slice(0, 40)}”`).join(", ");

/** The words that carry the subject, shortened so that Uzbek and Russian endings do not hide a match. */
function keywords(text: string, language: Language, max = 60): { word: string; stem: string }[] {
  const found = new Map<string, string>();
  for (const word of wordsOf(text, language)) {
    const stem = word.slice(0, Math.max(3, Math.min(5, word.length - 1)));
    if (word.length >= 4 && !/^\d/.test(word) && !GENERIC_WORDS.has(word) && !RULES[language].common.has(word) && !found.has(stem)) found.set(stem, word);
  }
  return [...found].slice(0, max).map(([stem, word]) => ({ word, stem }));
}

type Finding = [penalty: number, reason: string, advice: string];
/** Full marks minus what was found; the two most serious findings are explained. */
function grade(id: CriterionId, findings: (Finding | false | undefined)[]): Criterion {
  const found = findings.filter((finding): finding is Finding => Boolean(finding)).sort((a, b) => b[0] - a[0]);
  const score = Math.max(0, Math.round(100 - found.reduce((sum, [penalty]) => sum + penalty, 0)));
  const explained = found.slice(0, 2);
  return { id, score, ...(found.length ? { reason: explained.map(([, reason]) => reason).join(" "), advice: explained.map(([, , advice]) => advice).join(" ") } : {}) };
}

function judgeHook(hook: string, language: Language, story: boolean): Criterion {
  const rules = RULES[language];
  const words = wordsOf(hook, language);
  if (!words.length) return grade("hook", [[100, "There is no opening line.", "Begin with one short sentence that makes people want to know more."]]);
  const attention = /[?!\d]/.test(hook) || startsWithAny(words, rules.attention) || words.some((word) => rules.you.test(word));
  return grade("hook", [
    hook.length > 220 ? [45, `The opening has ${hook.length} characters.`, "Cut it to one sentence; Instagram shows only about 125 characters before “more”."]
      : hook.length > 125 && [25, `The opening has ${hook.length} characters, and Instagram shows only about 125 before “more”.`, "Put the strongest words first, or shorten it."],
    words.length < 3 && [20, "The opening is only a word or two.", "Say what the viewer will get or what is surprising."],
    rules.slowOpening.test(plain(hook, language).trim()) && [35, "It opens with a greeting or an announcement, which people scroll past.", "Drop the introduction and start with the point itself."],
    // A plain statement can be a strong opening, so this alone is a hint and not a low score.
    !attention && [story ? 20 : 25, "It has no question, number, contrast or direct address.", "Ask a question, name a number or a common mistake, or speak to the viewer."],
  ]);
}

function judgeReadability(text: string, language: Language, scenes: Episode["scenes"] = []): Criterion {
  const limit = RULES[language].sentence;
  const sentences = sentencesOf(text);
  const lengths = sentences.map((sentence) => wordsOf(sentence, language).length).filter(Boolean);
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const average = Math.round(total / Math.max(1, lengths.length));
  const longest = Math.max(0, ...lengths);
  const block = Math.max(0, ...text.split(/\r?\n/).map((line) => wordsOf(line, language).length));
  const shouted = (text.match(/\p{L}{4,}/gu) ?? []).filter((word) => word === word.toUpperCase() && word !== word.toLowerCase()).length;
  // About three words a second is a brisk reading voice.
  const rushed = scenes.flatMap(({ narration, durationSeconds }, index) => (wordsOf(narration, language).length > durationSeconds * 3.2 ? [index + 1] : []));
  return grade("readability", [
    total < 5 && [40, "There is almost no text.", "Add the main point in a few sentences."],
    average > limit * 1.5 ? [50, `Sentences average ${average} words.`, `Split them; aim for ${limit} words or fewer.`]
      : average > limit ? [32, `Sentences average ${average} words, which is long for a phone screen.`, `Split the longest ones; aim for ${limit} words or fewer.`]
        : longest > limit * 2 && [32, `One sentence has ${longest} words.`, `Split it; aim for ${limit} words or fewer.`],
    block > 90 && [25, `One paragraph has ${block} words without a line break.`, "Break it into short paragraphs or a list."],
    shouted >= 5 && shouted > total * 0.2 && [20, "Much of the text is in capital letters.", "Keep capitals for one or two words."],
    /\*\*\S|^#{1,6} /m.test(text) && [15, "It contains formatting marks such as ** or #, which Instagram shows as they are.", "Remove the marks."],
    rushed.length > 0 && [Math.min(45, 15 + 15 * rushed.length), `Too much narration for the time in scene ${rushed.join(", ")}.`, "Shorten the narration or give the scene more seconds."],
  ]);
}

const LANGUAGE_NAMES: Record<Language, string> = { uz: "Uzbek", ru: "Russian", en: "English" };
function judgeLanguage(text: string, language: Language): Criterion {
  const cyrillic = count(text, /\p{Script=Cyrillic}/gu);
  const latin = count(text, /\p{Script=Latin}/gu);
  const letters = Math.max(1, cyrillic + latin);
  const words = wordsOf(text, language);
  const common = (of: Language) => wordsOf(text, of).filter((word) => RULES[of].common.has(word)).length;
  const foreign = (Object.keys(RULES) as Language[]).filter((other) => other !== language).sort((a, b) => common(b) - common(a))[0];
  const wrongAlphabet = language === "ru" ? latin / letters > 0.66 : language === "en" && cyrillic / letters > 0.2;
  const wrongLanguage = wrongAlphabet || (words.length >= 12 && common(foreign) >= 3 && common(foreign) > 2 * common(language));
  const mixedWords = [...new Set(text.match(/[\p{L}]+/gu) ?? [])].filter((word) => /\p{Script=Cyrillic}/u.test(word) && /\p{Script=Latin}/u.test(word)).slice(0, 3);
  const apostrophes = new Set([...text.matchAll(/[oOgG](['ʻʼ‘’`´])/g)].map(([, mark]) => mark));
  const doubled = sentencesOf(text).flatMap((sentence) => wordsOf(sentence, language).filter((word, index, all) => word === all[index - 1] && RULES[language].common.has(word) && !EMPHASIS.test(word))).slice(0, 3);
  const placeholder = /\{\{[^{}]{0,60}\}\}|lorem ipsum|\[(your|insert|name|ismingiz|ваш|имя)[^[\]]{0,60}\]/i.exec(text)?.[0];
  return grade("language", [
    wrongLanguage && [60, `Much of the text is not in ${LANGUAGE_NAMES[language]}.`, `Rewrite it in ${LANGUAGE_NAMES[language]}, or choose the language it is in.`],
    language === "uz" && !wrongLanguage && Math.min(cyrillic, latin) / letters > 0.15 && [35, "Latin and Cyrillic letters are mixed.", "Use one alphabet throughout."],
    mixedWords.length > 0 && [20, `Some words mix Latin and Cyrillic letters: ${quote(mixedWords)}.`, "Type these words again; search and hashtags do not recognise them."],
    language === "uz" && apostrophes.size > 1 && [10, "The letters o‘ and g‘ are written with different apostrophes.", "Use the same mark everywhere."],
    doubled.length > 0 && [15, `A word is written twice in a row: ${quote(doubled)}.`, "Delete the repeated word."],
    /[!?]{3,}/.test(text) && [15, "There are several exclamation or question marks in a row.", "One is enough."],
    placeholder !== undefined && [45, `An unfinished placeholder is left in the text: ${quote([placeholder])}.`, "Fill it in or delete it."],
  ]);
}

/** Null if there is nothing to compare with, too little to tell, or the idea is in another language and so cannot match. */
function judgeRelevance(text: string, language: Language, brief: EvaluationContext["brief"]): Criterion | null {
  const wanted = keywords(brief?.topic ?? "", language, 200);
  const words = wordsOf(text, language);
  if (!wanted.length || !words.length) return null;
  const missing = wanted.filter(({ stem }) => !words.some((word) => word.startsWith(stem)));
  const topicLanguage = detectLanguage(brief!.topic);
  if (missing.length === wanted.length && (wanted.length === 1 || (topicLanguage && topicLanguage !== language))) return null;
  // A long source is not expected to come back word for word.
  const share = Math.min(1, (wanted.length - missing.length) / Math.min(wanted.length, 12));
  const audience = keywords(brief?.audience ?? "", language);
  const addressed = words.some((word) => RULES[language].you.test(word)) || audience.some(({ stem }) => words.some((word) => word.startsWith(stem)));
  return grade("relevance", [
    share < 0.5 && [70 - 140 * share, `Few words of your idea appear in the text. Missing: ${quote(missing.slice(0, 4).map(({ word }) => word))}.`, "Name the subject directly. If the text is about your idea in other words or another language, ignore this."],
    audience.length > 0 && !addressed && [15, "The text neither speaks to the reader nor mentions your audience.", "Say who it is for, or address them directly."],
  ]);
}

function judgeCallToAction(text: string, language: Language): Criterion {
  const words = wordsOf(text, language);
  const actions = RULES[language].actions.filter((action) => words.some((word) => word.startsWith(action)));
  return grade("callToAction", [
    !actions.length && [words.length ? 60 : 100, words.length ? "It does not ask for a specific action." : "There is no call to action.", "Ask for one thing with a verb: save, comment, follow, send to a friend."],
    actions.length > 3 && [20, "It asks for several things at once.", "Keep the one action that matters most."],
    words.length > 30 && [25, `It has ${words.length} words.`, "Shorten it to one sentence."],
  ]);
}

function judgeHashtags(tags: string[], text: string, language: Language, brief: EvaluationContext["brief"]): Criterion {
  const names = tags.map((tag) => plain(tag.replace(/^#/, ""), language));
  const generic = names.filter((name) => GENERIC_TAGS.has(name)).length;
  const subject = keywords(`${brief?.topic ?? ""} ${text}`, language, 400);
  const words = wordsOf(text, language);
  const related = names.some((name) => subject.some(({ stem }) => name.includes(stem)) || (name.length >= 3 && words.some((word) => word.startsWith(name))));
  return grade("hashtags", names.length ? [
    names.length < 3 && [20, `There ${names.length === 1 ? "is only one hashtag" : "are only two hashtags"}.`, "Use 3 to 15, from broad to specific."],
    names.length > 15 && [20, `There are ${names.length} hashtags, which looks like spam.`, "Keep the 5 to 15 closest to the subject."],
    new Set(names).size < names.length && [15, "Some hashtags are repeated.", "Remove the duplicates."],
    generic * 2 > names.length && [35, "Most hashtags are general ones such as #viral, which reach nobody in particular.", "Replace them with words your audience searches for."],
    !related && generic < names.length && [35, "No hashtag shares a word with the text.", "Add hashtags that name the subject, in the language of the text."],
  ] : [[100, "There are no hashtags.", "Add 3 to 15 that name the subject and the audience."]]);
}

function judgeRepetition(parts: string[], language: Language): Criterion {
  const text = parts.join("\n");
  const words = wordsOf(text, language);
  const sentences = sentencesOf(text).map((sentence) => wordsOf(sentence, language)).filter((sentence) => sentence.length >= 4).map((sentence) => sentence.join(" "));
  const twice = [...new Set(sentences.filter((sentence, index) => sentences.indexOf(sentence) !== index))];
  const tally = new Map<string, number>();
  for (let index = 0; index + 4 <= words.length; index += 1) { const phrase = words.slice(index, index + 4).join(" "); tally.set(phrase, (tally.get(phrase) ?? 0) + 1); }
  const phrase = [...tally].sort((a, b) => b[1] - a[1])[0];
  const uses = new Map<string, number>();
  for (const word of words) if (word.length >= 4 && !RULES[language].common.has(word)) uses.set(word, (uses.get(word) ?? 0) + 1);
  const favourite = [...uses].sort((a, b) => b[1] - a[1])[0];
  return grade("repetition", [
    twice.length > 0 && [Math.min(70, 20 + 15 * twice.length), `${twice.length === 1 ? "A sentence is" : `${twice.length} sentences are`} written more than once: ${quote(twice.slice(0, 1))}.`, "Delete the repeats, or say something new in their place."],
    !twice.length && phrase && phrase[1] >= 3 && [35, `The phrase ${quote([phrase[0]])} appears ${phrase[1]} times.`, "Keep it once and rephrase the others."],
    favourite && favourite[1] >= 6 && favourite[1] > words.length * 0.08 && [32, `The word ${quote([favourite[0]])} appears ${favourite[1]} times.`, "Use a synonym, or rebuild some of the sentences."],
  ]);
}

/** A name as it begins a word: "Маша" must be found in "Машу", "Zumrad" in "Zumradning". */
const isNamed = (name: string, words: string[], language: Language) => wordsOf(name, language).some((part) => words.some((word) => word.startsWith(part.length > 3 ? part.slice(0, -1) : part)));

function judgeSeries({ characters, episodes }: Series, language: Language): Criterion {
  const texts = episodes.map(({ title, summary }) => wordsOf(`${title} ${summary}`, language));
  const unused = characters.filter(({ name }) => !isNamed(name, texts.flat(), language)).map(({ name }) => name);
  const titles = episodes.map(({ title }) => plain(title, language).trim());
  const stems = episodes.map(({ title, summary }) => keywords(`${title} ${summary}`, language).map(({ stem }) => stem));
  const apart = episodes.flatMap((_episode, index) => {
    const others = new Set(stems.filter((_stems, other) => other !== index).flat());
    return episodes.length > 1 && !characters.some(({ name }) => isNamed(name, texts[index], language)) && !stems[index].some((stem) => others.has(stem)) ? [index + 1] : [];
  });
  return grade("coherence", [
    unused.length > 0 && [Math.min(60, 20 * unused.length), `These characters are in no episode: ${quote(unused.slice(0, 4))}.`, "Give them a part in a summary, or remove them from the cast."],
    new Set(titles).size < titles.length && [35, "Two episodes have the same title.", "Name each episode after what changes in it."],
    apart.length > 0 && [Math.min(70, 35 * apart.length), `Episode ${apart.join(", ")} shares no character or subject with the others.`, "Mention who or what carries over from the episode before."],
  ]);
}

function judgeEpisode({ scenes }: Episode, language: Language, { characters, about }: NonNullable<NonNullable<EvaluationContext["brief"]>["story"]>): Criterion | null {
  const cast = new Set(characters.map((name) => plain(name, language).trim()));
  const unknown = [...new Set(scenes.flatMap(({ characterNames }) => characterNames).filter((name) => !cast.has(plain(name, language).trim())))];
  const told = wordsOf(scenes.map(({ narration }) => narration).join(" "), language);
  const appears = scenes.some(({ characterNames }) => characterNames.some((name) => cast.has(plain(name, language).trim()))) || characters.some((name) => isNamed(name, told, language));
  const subject = keywords(about, language);
  // A series written by hand may have neither a cast nor a plan yet.
  if (!characters.length && !subject.length) return null;
  const linked = subject.some(({ stem }) => told.some((word) => word.startsWith(stem)));
  return grade("coherence", [
    unknown.length > 0 && [Math.min(50, 32 + 9 * (unknown.length - 1)), `These names are not in the cast: ${quote(unknown.slice(0, 4))}.`, "Use the names from the series, or add the character there first."],
    characters.length > 0 && !appears && [60, "None of the series' characters appears in this episode.", "Put at least one of them in a scene, so viewers recognise the series."],
    subject.length > 0 && !linked && !appears && [32, "The narration shares no words with the plan of the series.", "Link it to the summary or to the episode before."],
  ]);
}

const average = (criteria: Criterion[]) => ({ score: Math.round(criteria.reduce((sum, { score }) => sum + score, 0) / criteria.length) / 100, criteria });
const joined = (...parts: string[]) => parts.filter((part) => part.trim()).join("\n\n");

export const contentRules: Evaluator = {
  id: "content-rules",
  version: "2",
  method: "heuristic",
  async evaluate(output, { taskType, language: requested, brief }) {
    if (!Object.hasOwn(RULES, requested)) return null;
    const language = requested as Language;
    const shared = (text: string, parts: string[]) => [judgeLanguage(text, language), judgeRelevance(text, language, brief), judgeRepetition(parts, language)];
    const report = (...criteria: (Criterion | null)[]) => average(criteria.filter((item) => item !== null));

    if (["content_caption", "content_carousel", "content_reel_script", "content_story"].includes(taskType)) {
      const { hook, body, callToAction, hashtags } = output as Content;
      const text = joined(hook, body, callToAction);
      return report(
        judgeHook(hook, language, false),
        judgeReadability(text, language),
        judgeCallToAction(callToAction, language),
        judgeHashtags(hashtags, text, language, brief),
        ...shared(text, [hook, body, callToAction]),
      );
    }
    if (taskType === "story_series") {
      const series = output as Series;
      const text = joined(series.logline, ...series.episodes.map(({ summary }) => summary));
      return report(judgeReadability(text, language), judgeSeries(series, language), ...shared(joined(series.title, text, ...series.episodes.map(({ title }) => title)), [text]));
    }
    if (taskType === "story_episode" || taskType === "autopilot_script") {
      const episode = output as Episode;
      if (!episode.scenes.length) return null;
      const narration = episode.scenes.map((scene) => scene.narration).join("\n");
      const text = joined(narration, episode.caption);
      return report(
        judgeHook(episode.scenes[0].narration, language, true),
        judgeReadability(narration, language, episode.scenes),
        judgeCallToAction(episode.caption, language),
        judgeHashtags(episode.hashtags, text, language, brief),
        brief?.story ? judgeEpisode(episode, language, brief.story) : null,
        // The caption may repeat a line of the story.
        ...shared(text, [narration]),
      );
    }
    return null;
  },
};
