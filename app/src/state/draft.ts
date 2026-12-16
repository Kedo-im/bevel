/** Source numbers go; code keeps its brackets. */
const stripCites = (s: string) => s.split(/(```[\s\S]*?(?:```|$)|`[^`\n]+`)/).map((p, i) => (i % 2 ? p : p.replace(/\s?\[\d{1,2}(?:\s*,\s*\d{1,2})*\]/g, ''))).join('').trim();

/** An answer as a plain note, for when the Bevel can't write one (an older Core, or offline). */
export function noteFromAnswer(question: string, answer: string): { title: string; text: string } {
  return { title: question.length > 80 ? `${question.slice(0, 77).trimEnd()}…` : question, text: stripCites(answer) };
}
