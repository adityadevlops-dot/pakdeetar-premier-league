export interface LeagueRules {
  id: number;
  body: string;
  updated_at: string;
}

export interface RuleSection {
  title: string | null;
  paragraphs: string[];
}

/**
 * Splits the admin-written rules into sections. A line that starts with a
 * number ("1. Toss", "2) Overs") begins a new section; other lines are
 * paragraphs. Works for plain text too (no numbers = one flow of paragraphs).
 */
export function parseRules(body: string): RuleSection[] {
  const sections: RuleSection[] = [];
  let current: RuleSection | null = null;

  for (const raw of body.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const numbered = line.match(/^(\d+)[.)]\s+(.*)$/);
    if (numbered) {
      current = { title: `${numbered[1]}. ${numbered[2]}`, paragraphs: [] };
      sections.push(current);
    } else {
      if (!current) {
        current = { title: null, paragraphs: [] };
        sections.push(current);
      }
      current.paragraphs.push(line);
    }
  }
  return sections;
}
