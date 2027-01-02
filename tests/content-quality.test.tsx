// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { composeDraft } from "@/features/drafts/sections";
import { QualityPanel } from "@/features/quality/quality-panel";
import { CRITERIA, GOOD_SCORE, type CriterionId, type QualityReport } from "@/features/quality/report";
import { checkQuality } from "@/server/ai/content-generator";
import { contentRules, type Content, type Episode, type Series } from "@/server/ai/content-rules";
import { evaluateOutput, toReport, type EvaluationContext, type EvaluationResult, type Evaluator } from "@/server/ai/evaluation";
import { draftContent, draftQuality, episodeQuality, seriesQuality } from "@/server/quality";

type Language = "uz" | "ru" | "en";
const GOOD: Record<Language, { topic: string; content: Content }> = {
  uz: { topic: "Byudjetni tejash: oilaviy xarajatlar", content: {
    hook: "Nega oylik maosh uch kunda tugaydi?",
    body: "Ko'pchilik oilaviy byudjetni yozib bormaydi.\n\n1. Har kuni xarajatlarni daftarga yozing.\n2. Oziq-ovqatni ro'yxat bilan oling.\n3. Tejash uchun alohida hisob oching.\n\nBir oydan keyin farqni o'zingiz ko'rasiz.",
    callToAction: "Ro'yxatni yo'qotmaslik uchun postni saqlab qo'ying.", hashtags: ["#byudjet", "#tejash", "#oila", "#pul"] } },
  ru: { topic: "Домашняя выпечка для начинающих", content: {
    hook: "Почему тесто не поднимается? Три частые ошибки",
    body: "Холодное молоко останавливает дрожжи.\n\nСтарая мука даёт плотный мякиш.\n\nДуховка должна прогреться заранее, иначе выпечка осядет.\n\nНачинающие пекари чаще всего забывают о времени.",
    callToAction: "Сохраните пост до следующей выпечки.", hashtags: ["#выпечка", "#тесто", "#домашнийхлеб"] } },
  en: { topic: "Affordable meal prep for students", content: {
    hook: "You spend $40 a week on lunch. Here is the fix.",
    body: "Cook one pot of rice on Sunday.\n\nRoast two trays of vegetables.\n\nMeal prep takes an hour, and students on a budget eat well until Thursday.",
    callToAction: "Save this for your next shopping trip.", hashtags: ["#mealprep", "#studentfood", "#budgetmeals"] } },
};
const judge = async (taskType: string, language: string, output: unknown, brief?: EvaluationContext["brief"]) => (await checkQuality(output, { taskType, language, brief }))!;
const caption = (language: Language, changes: Partial<Content> = {}) => judge("content_caption", language, { ...GOOD[language].content, ...changes }, { topic: GOOD[language].topic });
const of = (report: QualityReport, id: CriterionId) => report.criteria.find((item) => item.id === id)!;

describe("content rules", () => {
  it.each(["uz", "ru", "en"] as const)("find nothing serious in a good %s caption and judge seven criteria", async (language) => {
    const report = await caption(language);
    expect(report.criteria.map(({ id }) => id).sort()).toEqual(["callToAction", "hashtags", "hook", "language", "readability", "relevance", "repetition"]);
    expect(report.criteria.filter(({ score }) => score < GOOD_SCORE)).toEqual([]);
    expect(report.score).toBe(Math.round(report.criteria.reduce((sum, { score }) => sum + score, 0) / report.criteria.length));
  });

  it("read Uzbek in Cyrillic letters like Uzbek in Latin letters", async () => {
    const text = { hook: "Нега ойлик маош уч кунда тугайди?", body: "Ҳар куни оилавий харажатларни дафтарга ёзинг. Бюджетни бирга режалаштиринг.", callToAction: "Постни сақлаб қўйинг.", hashtags: ["#бюджет", "#тежаш", "#оила"] };
    expect((await judge("content_caption", "uz", text, { topic: "Oilaviy byudjet" })).criteria.filter(({ score }) => score < GOOD_SCORE)).toEqual([]);
  });

  const weak: [CriterionId, Language, Partial<Content>, RegExp][] = [
    ["hook", "uz", { hook: "Assalomu alaykum hammaga, bu mening sahifam" }, /greeting/],
    ["hook", "ru", { hook: "Привет, сегодня расскажу про тесто" }, /greeting/],
    ["hook", "en", { hook: "Hello everyone, this is a post about lunch" }, /greeting/],
    ["hook", "en", { hook: "" }, /no opening/],
    ["readability", "en", { body: "We cook rice and we cook beans and then we wash every pot and pan that is in the kitchen because the sink is small and the day is long and nobody else in the house is going to do it for us before the evening comes" }, /One sentence has/],
    ["language", "en", { body: "Это совсем другой язык, и никто из читателей его не поймёт без перевода." }, /not in English/],
    ["language", "ru", { body: "You can cook this with the rice that is in the cupboard, and it is on the table in an hour." }, /not in Russian/],
    ["language", "uz", { body: "Это совсем не тот язык, который нужен, и читатели его не поймут, потому что всё на русском. Это же не для них, а для вас." }, /not in Uzbek/],
    ["language", "en", { body: "Cook rice for [your name here] on Sunday." }, /placeholder/],
    ["relevance", "uz", { hook: "Nega mushuk uxlaydi?", body: "Mushuklar kuniga o'n olti soat uxlaydi. Ular kechasi faol.", callToAction: "Do'stingizga yuboring." }, /Few words of your idea/],
    ["relevance", "en", { hook: "Why do cats sleep?", body: "Cats sleep sixteen hours and hunt at dusk.", callToAction: "Send it to a cat person." }, /Few words of your idea/],
    ["callToAction", "uz", { callToAction: "Hammasi shu edi" }, /does not ask/],
    ["callToAction", "ru", { callToAction: "Вот и всё на сегодня" }, /does not ask/],
    ["callToAction", "en", { callToAction: "" }, /no call to action/],
    ["hashtags", "en", { hashtags: ["#viral", "#fyp", "#reels"] }, /general/],
    ["hashtags", "ru", { hashtags: ["#кошки", "#море", "#спорт"] }, /No hashtag/],
    ["hashtags", "uz", { hashtags: [] }, /no hashtags/],
    ["repetition", "en", { body: "Cook one pot of rice. Cook one pot of rice. Cook one pot of rice. Wash the meal prep boxes. Wash the meal prep boxes." }, /more than once/],
  ];
  it.each(weak)("explain a weak %s (%s, case %#)", async (id, language, changes, reason) => {
    const found = of(await caption(language, changes), id);
    expect(found.score).toBeLessThan(GOOD_SCORE);
    expect(found.reason).toMatch(reason);
    expect(found.advice).toBeTruthy();
  });

  it("do not take ordinary words for a greeting, a repeat or an address", async () => {
    expect(of(await caption("en", { hook: "High heat ruins rice. Here is why." }), "hook").score).toBe(100);
    expect(of(await caption("uz", { body: "Byudjet juda juda muhim. Oilaviy xarajatlarni yozing." }), "language").score).toBe(100);
    expect(of(await caption("en", { body: "That was all about it. It is a meal prep for students." }), "language").score).toBe(100);
  });

  it("leave relevance out instead of guessing", async () => {
    const { content } = GOOD.uz;
    for (const brief of [undefined, { topic: "" }, { topic: "Домашняя выпечка" }]) {
      expect((await judge("content_caption", "uz", content, brief)).criteria.map(({ id }) => id)).not.toContain("relevance");
    }
  });

  const SERIES: Series = {
    title: "Zumrad va Qimmat", logline: "Mehribon qiz haqida ertak.", characters: [{ name: "Zumrad" }, { name: "Qimmat" }],
    episodes: [{ title: "O'rmonda", summary: "Zumrad o'rmonda adashib qoladi." }, { title: "Sandiq", summary: "Zumradning sandig'ini ko'rgan Qimmat ham yo'lga chiqadi." }],
  };
  it("judge whether episodes belong together", async () => {
    expect(of(await judge("story_series", "uz", SERIES, { topic: "Zumrad va Qimmat" }), "coherence").score).toBe(100);
    const loose = { ...SERIES, characters: [...SERIES.characters, { name: "Kampir" }, { name: "Dehqon" }], episodes: [...SERIES.episodes, { title: "Sandiq", summary: "Kosmik kema Marsga uchadi." }] };
    const coherence = of(await judge("story_series", "uz", loose), "coherence");
    expect(coherence.score).toBeLessThan(40);
    expect(coherence.reason).toContain("same title");
  });

  it("judge an episode against its series", async () => {
    const scene = (narration: string, characterNames: string[]) => ({ narration, visual: "A forest", durationSeconds: 5, characterNames });
    const episode: Episode = { scenes: [scene("Nega Zumrad o'rmonda yolg'iz qoldi?", ["Zumrad"]), scene("Yo'lda u uycha ko'rdi.", ["Zumrad"])], caption: "Davomini kuting va sahifani kuzating.", hashtags: ["#zumrad", "#ertak", "#bolalar"] };
    const brief = { topic: "O'rmonda Zumrad", story: { characters: ["Zumrad", "Qimmat"], about: "Mehribon qiz haqida ertak" } };
    const good = await judge("story_episode", "uz", episode, brief);
    expect(good.criteria).toHaveLength(Object.keys(CRITERIA).length);
    expect(good.criteria.filter(({ score }) => score < GOOD_SCORE)).toEqual([]);
    const strange = { ...episode, scenes: [scene("Robot kemani boshqaradi.", ["Robot"]), scene(Array(40).fill("tez").join(" "), [])] };
    const bad = await judge("story_episode", "uz", strange, brief);
    expect(of(bad, "coherence")).toMatchObject({ score: expect.any(Number), reason: expect.stringContaining("None of the series' characters"), advice: expect.any(String) });
    expect(of(bad, "coherence").score).toBeLessThan(GOOD_SCORE);
    expect(of(bad, "readability").reason).toContain("scene 2");
  });

  it("have nothing to say about ideas, single sections and other languages", async () => {
    for (const [taskType, language] of [["idea_generation", "en"], ["content_section", "en"], ["content_caption", "de"]]) expect(await checkQuality(GOOD.en.content, { taskType, language })).toBeNull();
  });

  it("stay fast on the longest and strangest drafts", async () => {
    const started = Date.now();
    for (const piece of [".", "{{", "[your", "a ", "Bir ikki uch to'rt besh. ", "#", "\n"]) await draftQuality({ body: { text: piece.repeat(20_000 / piece.length) }, draftType: "caption" }, { title: "Bir ikki" });
    expect(Date.now() - started).toBeLessThan(3_000);
  });
});

// Ordinary posts that an earlier version of the rules marked down for no good reason.
describe("calibration", () => {
  it.each([
    ["uz, Latin", "Choyxona oshi siri", "Choyxonada osh nega boshqacha mazali?\n\nSiri guruchda emas, yog'da. Dumba yog'ini past olovda eriting.\n\nSiz oshga nima qo'shasiz? Izohda yozing!\n\n#osh #palov #retsept"],
    ["uz, Cyrillic", "Чойхона оши сири", "Чойхонада ош нега бошқача мазали?\n\nСири гуручда эмас, ёғда. Думба ёғини паст оловда эритинг.\n\nСиз ошга нима қўшасиз? Изоҳда ёзинг!\n\n#ош #палов #рецепт"],
    ["uz, no common words", "Bo'yin og'rig'i", "Bo'yin og'rig'iga uch mashq\n\nYelkangizni tushiring. Boshingizni sekin buring.\n\nProfildagi havola orqali yoziling.\n\n#boyin #mashq #salomatlik"],
    ["ru, endings", "Боль в шее", "Три упражнения от боли в шее\n\nОпустите плечи. Медленно поверните голову.\n\nЗапишитесь на консультацию по ссылке в профиле.\n\n#шея #здоровье #упражнения"],
    ["ru, brand names", "iPhone быстро садится", "Почему iPhone быстро садится\n\nОтключите Background App Refresh. Уберите Always On Display.\n\nСохраните пост.\n\n#iphone #apple #гаджеты"],
    ["en, plain statement", "Cast iron care", "My grandmother kept her cast iron away from soap.\n\nI laughed. Then I ruined three pans.\n\nBook a class through the link in bio.\n\n#castiron #kitchen #cooking"],
  ])("finds nothing weak in: %s", async (_name, title, text) => {
    const { report } = (await draftQuality({ body: { text }, draftType: "caption" }, { title }))!;
    expect(report.criteria.filter(({ score }) => score < GOOD_SCORE)).toEqual([]);
    expect(report.criteria).toHaveLength(7);
  });

  it("does not compare a text with an idea in another language, or with a single word", async () => {
    for (const topic of ["How to save money every month", "Как экономить деньги", "Sarmoya"]) expect((await judge("content_caption", "uz", GOOD.uz.content, { topic })).criteria.map(({ id }) => id)).not.toContain("relevance");
  });

  it("does not hold the numbered title of an unplanned episode against it", async () => {
    for (const [language, title, narration] of [["uz", "1-qism", "Kichkina bulut cho'lga yo'l oldi."], ["ru", "Эпизод 1", "Маленькое облако отправилось в пустыню."], ["en", "Episode 1", "A small cloud set off for the desert."]]) {
      const series = { title: "TEST Reel", logline: "", sourceText: "A test", language, characters: [] };
      const episode = { number: 1, title, summary: "" };
      const report = await episodeQuality(series, { ...episode, scenes: [{ narration, onScreenText: "", visual: "A cloud", durationSeconds: 5, characterIds: [] }], caption: "", hashtags: [] }, [episode]);
      expect(report!.criteria.map(({ id }) => id).filter((id) => id === "relevance" || id === "coherence")).toEqual([]);
    }
  });

  it("leaves a criterion it cannot judge out of the total", async () => {
    const without = await judge("content_caption", "en", GOOD.en.content);
    const off = await judge("content_caption", "en", GOOD.en.content, { topic: "Winter tyre change" });
    expect([without.criteria.length, without.score]).toEqual([6, 100]);
    expect([off.criteria.length, off.score]).toEqual([7, 90]);
  });
});

describe("the evaluator registry", () => {
  const context = { taskType: "content_caption", language: "en" };
  const evaluator = (answer: unknown, method: Evaluator["method"] = "model"): Evaluator => ({ id: "mock", version: "1", method, evaluate: async () => answer as EvaluationResult });

  it("accepts a mock model evaluator and turns its answer into a report", async () => {
    const record = await evaluateOutput([evaluator({ score: 0.5, criteria: [{ id: "hook", score: 40, reason: "Flat.", advice: "Ask something." }, { id: "language", score: 60, reason: "Stiff.", advice: "Simplify." }] })], "x", context);
    expect(toReport(record)).toEqual({ score: 50, criteria: [{ id: "hook", score: 40, reason: "Flat.", advice: "Ask something." }, { id: "language", score: 60, reason: "Stiff.", advice: "Simplify." }] });
  });

  it.each([
    ["a score above 100", [{ id: "hook", score: 101 }]], ["a fraction", [{ id: "hook", score: 80.5 }]], ["an unknown criterion", [{ id: "charm", score: 90 }]],
    ["a low score without a reason", [{ id: "hook", score: 20, advice: "Do better" }]], ["a low score without advice", [{ id: "hook", score: 20, reason: "Bad" }]],
    ["a criterion twice", [{ id: "hook", score: 90 }, { id: "hook", score: 80 }]], ["no criteria", []],
  ])("rejects %s", async (_name, criteria) => {
    expect(await evaluateOutput([evaluator({ score: 0.5, criteria })], "x", context)).toEqual({ semantic: "not_evaluated" });
  });

  it("does not wait for an evaluator that hangs, nor stumble over one that throws at once", async () => {
    const hangs: Evaluator = { ...evaluator(null), evaluate: () => new Promise(() => undefined) };
    const throws: Evaluator = { ...evaluator(null), evaluate: () => { throw new Error("down"); } };
    const record = await evaluateOutput([hangs, throws, contentRules], GOOD.en.content, context, 20);
    expect(record).toMatchObject({ semantic: "evaluated", results: [{ id: "content-rules" }] });
  });
});

describe("quality of stored content", () => {
  it("reads a generated draft by its headings and one written by hand without them", () => {
    const { content } = GOOD.en;
    expect(draftContent(composeDraft({ ...content, hashtags: content.hashtags.join(" ") }).replace(/\n/g, "\r\n"))).toMatchObject({ hook: content.hook, callToAction: content.callToAction, hashtags: content.hashtags });
    expect(draftContent("Why is rice sticky? You skip the rinse.\n\nRinse it twice.\n\nSave this tip. See you!\n\n#rice #cooking")).toEqual({ hook: "Why is rice sticky?", body: "You skip the rinse.\n\nRinse it twice.", callToAction: "Save this tip. See you!", hashtags: ["#rice", "#cooking"] });
    expect(draftContent("One line")).toEqual({ hook: "One line", body: "", callToAction: "", hashtags: [] });
  });

  it("has no report for an empty draft, an unplanned series or an episode without scenes", async () => {
    expect(await draftQuality({ body: { text: " \n" }, draftType: "story" })).toBeNull();
    const series = { title: "T", logline: "", sourceText: "", language: "en", characters: [] };
    expect(await seriesQuality(series, [{ number: 1, title: "Episode 1", summary: "" }])).toBeNull();
    expect(await episodeQuality(series, { number: 1, title: "Episode 1", summary: "", scenes: [], caption: "", hashtags: [] }, [])).toBeNull();
  });
});

it("shows the total, each criterion, and the reason and advice as text", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(<QualityPanel basis="The saved version." report={{ score: 65, criteria: [{ id: "hook", score: 30, reason: "<b>Flat</b>", advice: "Ask something." }, { id: "language", score: 100 }] }} />));
  expect(container.textContent).toContain("65 / 100");
  expect(container.textContent).toContain("HookImprove · 30<b>Flat</b>Ask something.");
  expect(container.textContent).toContain("Language100");
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});
