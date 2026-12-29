// `slipway guide [topic]`: the README of the surface it runs on, whole or one
// section at a time. The text is bundled from the .md file at build time, so
// it works offline and always describes the version that prints it.

import { UsageError } from "./args";

interface Section {
  title: string;
  /** Lines of the section, its sub-sections included: [from, to). */
  from: number;
  to: number;
}

/** Lower-case words, each after a space, punctuation dropped. */
const words = (text: string): string => ` ${text}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trimEnd();

function sectionsOf(lines: string[]): Section[] {
  const open: Array<Section & { level: number }> = [];
  const all: Section[] = [];
  let inCode = false;
  lines.forEach((line, i) => {
    if (line.startsWith("```")) inCode = !inCode;
    const heading = inCode ? null : /^(#{2,}) (.*)$/.exec(line);
    if (!heading) return;
    const level = heading[1].length;
    while (open.length > 0 && open[open.length - 1].level >= level) open.pop()!.to = i;
    const section = { title: heading[2].replace(/`/g, ""), from: i, to: lines.length, level };
    open.push(section);
    all.push(section);
  });
  return all;
}

/**
 * The guide, or the sections whose heading has a word starting with `topic`
 * (`image` and `images` both find "Images and videos").
 */
export function guide(readme: string, topic: string): string {
  const text = readme.trimEnd();
  if (!topic) return text;
  const lines = text.split("\n");
  const sections = sectionsOf(lines);
  const wanted = words(topic).replace(/(\w)s$/, "$1");
  const found = wanted.trim() ? sections.filter((s) => words(s.title).includes(wanted)) : [];
  if (found.length === 0) {
    throw new UsageError(`the guide has no section on "${topic}". It has:\n${sections.map((s) => `  ${s.title}`).join("\n")}`);
  }
  return found
    .filter((s) => !found.some((other) => other !== s && other.from <= s.from && s.to <= other.to))
    .map((s) => lines.slice(s.from, s.to).join("\n").trimEnd())
    .join("\n\n");
}
