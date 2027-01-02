/**
 * A draft is one text. The sections of a generated one are found by the headings
 * the generator writes, so drafts need no second copy of their content. Used by
 * the server and the browser.
 */

export const SECTION_IDS = ["hook", "body", "callToAction", "hashtags"] as const;
export type SectionId = (typeof SECTION_IDS)[number];
export const SECTION_NAMES: Record<SectionId, string> = { hook: "Hook (introduction)", body: "Body (main content)", callToAction: "Call to action", hashtags: "Hashtags" };
export const MAX_DRAFT_LENGTH = 20_000;

const HEADINGS = { hook: "HOOK", callToAction: "CALL TO ACTION", hashtags: "HASHTAGS" } as const;
type Headed = keyof typeof HEADINGS;
/** `heading` is where the heading line begins; `start` and `end` surround the content without the blank space around it. */
type Span = { heading: number; start: number; end: number };

/** The content between two offsets, without the blank space around it. */
function trimmed(text: string, from: number, to: number): { start: number; end: number } {
  const part = text.slice(from, to);
  const start = from + (part.length - part.trimStart().length);
  return { start, end: Math.max(start, from + part.trimEnd().length) };
}

/** A section under a heading ends at the first blank line, so text a user added further down is never taken for it. */
function headed(text: string, section: Headed): Span | null {
  const lines = [...text.matchAll(new RegExp(`^${HEADINGS[section]}[ \\t]*(?=\\r?$)`, "gm"))];
  // The hook opens the draft. The others close it, and a script may mention them earlier.
  const line = section === "hook" ? lines.find(({ index }) => !text.slice(0, index).trim()) : lines.at(-1);
  if (!line) return null;
  const headingEnd = line.index + line[0].length;
  const content = /^\r?\n(?![ \t]*(?:\r?\n|$))/.exec(text.slice(headingEnd));
  if (!content) return { heading: line.index, start: headingEnd, end: headingEnd };
  const from = headingEnd + content[0].length;
  const blank = /\r?\n[ \t]*\r?(?:\n|$)/.exec(text.slice(from));
  return { heading: line.index, ...trimmed(text, from, blank ? from + blank.index : text.length) };
}

function locate(text: string) {
  const hook = headed(text, "hook");
  const callToAction = headed(text, "callToAction");
  const hashtags = headed(text, "hashtags");
  const closing = Math.min(callToAction?.heading ?? text.length, hashtags?.heading ?? text.length);
  return { hook, callToAction, hashtags, body: trimmed(text, hook?.end ?? 0, closing), closing };
}

export type DraftSections = Record<SectionId, string>;

/** What each section says now; empty if the draft has none. */
export function readSections(text: string): DraftSections {
  const spans = locate(text);
  const read = (span: { start: number; end: number } | null) => (span ? text.slice(span.start, span.end) : "");
  return { hook: read(spans.hook), body: read(spans.body), callToAction: read(spans.callToAction), hashtags: read(spans.hashtags) };
}

/** New content must not contain what ends a section or begins another, or the next change would hit the wrong place. */
function clean(section: SectionId, value: string): string {
  const unheaded = value.trim().replace(/\r\n?/g, "\n").replace(/^(HOOK|CALL TO ACTION|HASHTAGS)[ \t]*$/gm, (heading) => `${heading.trim().charAt(0)}${heading.trim().slice(1).toLowerCase()}:`);
  return section === "body" ? unheaded : unheaded.replace(/\n[ \t]*(?:\n[ \t]*)+/g, "\n");
}

/** Puts new content in one section, adding the section if it is missing. Every other character stays as it is. */
export function replaceSection(text: string, section: SectionId, value: string): string {
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const content = clean(section, value).replace(/\n/g, newline);
  const gap = newline + newline;
  const spans = locate(text);
  const put = (start: number, end: number, inserted: string) => text.slice(0, start) + inserted + text.slice(end);

  if (section === "body") {
    const { start, end } = spans.body;
    if (start < end) return put(start, end, content);
    if (spans.hook) return put(spans.hook.end, spans.hook.end, gap + content);
    return put(spans.closing, spans.closing, spans.closing < text.length ? content + gap : content);
  }
  const span = spans[section];
  if (span) return put(span.start, span.end, span.start < span.end ? content : newline + content);
  const block = `${HEADINGS[section]}${newline}${content}`;
  if (section === "hook") return text.trim() ? block + gap + text : block;
  if (section === "callToAction" && spans.hashtags) return put(spans.hashtags.heading, spans.hashtags.heading, block + gap);
  return text.trim() ? text + gap + block : block;
}

/** The text of a newly generated draft. */
export function composeDraft(sections: DraftSections): string {
  return SECTION_IDS.map((section) => {
    const content = clean(section, sections[section]);
    return !content || section === "body" ? content : `${HEADINGS[section]}\n${content}`;
  }).filter(Boolean).join("\n\n");
}

/** Whole words that one language uses all the time and the other does not. */
const UZBEK_WORDS = /^(va|uchun|bilan|bu|yoki|siz|sizga|qanday|emas|kerak|har|bir|juda|nima|nega|biz|lekin|yangi|faqat|keyin|qiling|bering|oling|yozing|so'm|kun|kuni|ular|eng|ko'p|hech|shu|endi|bugun|ertaga)$/;
const ENGLISH_WORDS = /^(the|a|an|and|or|is|are|was|were|of|to|in|on|for|with|this|that|it|you|your|my|i|we|our|how|why|what|when|not|from|at|as|be|have|do|don't|every|here|her|his|she|he|they)$/;
/** Endings of Uzbek words in Latin letters that English words do not have. */
const UZBEK_ENDINGS = /.{2}(larni|lari|larga|larning|ingiz|ingizni|dagi|ydi|yapti|moqda|amiz|ayman)$/;
const UZBEK_CYRILLIC = /[ўқғҳ]|(?<!\p{L})(ва|нега|учун|билан|эмас|керак|каби|сиз|бир|бу|лекин)(?!\p{L})/iu;

/** Null if the text shows no sign of any. */
export function detectLanguage(text: string): "uz" | "ru" | "en" | null {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  const cyrillic = count(/\p{Script=Cyrillic}/gu);
  // Russian posts are often full of brand names in Latin letters.
  if (cyrillic * 2 > count(/\p{Script=Latin}/gu)) return UZBEK_CYRILLIC.test(text) ? "uz" : "ru";
  const words = text.toLowerCase().replace(/[ʻʼ‘’`]/g, "'").match(/\p{L}+(?:'\p{L}+)*/gu) ?? [];
  const uzbek = words.filter((word) => UZBEK_WORDS.test(word) || UZBEK_ENDINGS.test(word) || /[og]'(?!(?:s|d|ll|re|ve)$)\p{L}/u.test(word)).length;
  const english = words.filter((word) => ENGLISH_WORDS.test(word)).length;
  return uzbek || english ? (uzbek >= english ? "uz" : "en") : null;
}

/** A first choice for the language menu, which the user can change. Drafts do not store their language. */
export const guessLanguage = (text: string) => detectLanguage(text) ?? (/\p{L}/u.test(text) ? "en" : "uz");
