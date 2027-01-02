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

const UZBEK_WORDS = new Set(["va", "uchun", "bilan", "bu", "ham", "yoki", "siz", "qanday", "emas", "kerak", "har", "bir", "juda", "nima", "biz", "lekin"]);

/** A first choice for the language menu, which the user can change. Drafts do not store their language. */
export function guessLanguage(text: string): "uz" | "ru" | "en" {
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  if (count(/\p{Script=Cyrillic}/gu) > count(/\p{Script=Latin}/gu)) return /[ўқғҳ]/i.test(text) ? "uz" : "ru";
  const words = new Set(text.toLowerCase().match(/\p{L}+/gu) ?? []);
  return words.size === 0 || [...words].filter((word) => UZBEK_WORDS.has(word)).length >= 2 ? "uz" : "en";
}
