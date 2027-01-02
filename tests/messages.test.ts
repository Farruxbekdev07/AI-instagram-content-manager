import { describe, expect, it } from "vitest";
import { fill, languageCode, languageFromHeader, localizeChoice, MESSAGES, UI_LANGUAGES } from "@/features/i18n/messages";

/** Every text with its path, for example `brands.add`. */
const texts = (value: unknown, path = ""): [string, string][] => typeof value === "string" ? [[path, value]] : Object.entries(value as object).flatMap(([key, item]) => texts(item, path ? `${path}.${key}` : key));

describe("Uzbek, Russian and English texts", () => {
  const english = new Map(texts(MESSAGES.en));

  it.each(["uz", "ru"] as const)("%s has every text, with the same placeholders", (language) => {
    const own = new Map(texts(MESSAGES[language]));
    expect([...own.keys()].sort()).toEqual([...english.keys()].sort());
    for (const [path, text] of own) {
      expect(text.trim(), path).not.toBe("");
      expect((text.match(/\{\w+\}/g) ?? []).sort(), path).toEqual((english.get(path)!.match(/\{\w+\}/g) ?? []).sort());
    }
  });

  it("is translated, in the right script", () => {
    for (const [path, text] of texts(MESSAGES.ru)) if (path !== "common.or") expect(text, path).toMatch(/\p{Script=Cyrillic}/u);
    for (const [path, text] of texts(MESSAGES.uz)) expect(text, path).not.toMatch(/\p{Script=Cyrillic}/u);
    const same = texts(MESSAGES.uz).filter(([path, text]) => english.get(path) === text).map(([path]) => path);
    expect(same).toEqual([]);
  });

  it("fills in values", () => expect(fill(MESSAGES.uz.onboarding.step, { n: 2, total: 6 })).toBe("2-qadam, jami 6 ta"));

  it("follows the order of preference of the browser", () => {
    expect(languageFromHeader("ru-RU,ru;q=0.9,en;q=0.8")).toBe("ru");
    expect(languageFromHeader("de,en;q=0.5,uz-Latn-UZ;q=0.9")).toBe("uz");
    expect(languageFromHeader("uz;q=0,ru;q=0.1")).toBe("ru");
    expect(languageFromHeader("de")).toBe("en");
    expect(languageFromHeader(null)).toBe("en");
  });

  it("shows a ready answer in the language of the reader and keeps the customer's own words", () => {
    for (const from of UI_LANGUAGES) expect(localizeChoice("niches", MESSAGES[from].niches.food, "ru")).toBe(MESSAGES.ru.niches.food);
    expect(localizeChoice("tones", "Friendly", "uz")).toBe("Do'stona");
    expect(localizeChoice("niches", "Non va shirinliklar", "ru")).toBe("Non va shirinliklar");
  });

  it("reads the language of a creator profile", () => {
    expect(languageCode("Russian")).toBe("ru");
    expect(languageCode("something typed by hand")).toBe("uz");
  });
});
