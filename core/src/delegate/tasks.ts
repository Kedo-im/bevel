import type { TaskKind } from '../../../shared/protocol.ts';
import type { Hit } from '../knowledge/search.ts';
import type { Turn } from '../assistant.ts';

/**
 * Requests to make something (an email, a plan, code) rather than to look something up.
 * Fixed rules, so the owner can predict them: it has to be asked for, so "What's my launch
 * plan?" stays a question for the library.
 */
const LEAD = /^(?:(?:hey|hi|hello|ok(?:ay)?|so|now|then|please|bevel|also)[\s,!.]+)*(?:(?:can|could|would|will) (?:you|u) (?:please |kindly )?|(?:please )?help me (?:to |with )?|i(?:'d| would) like (?:you )?(?:to |help )?|i (?:need|want) (?:you |help )?(?:to )?|let['’]?s )*(?:please )?/i;

const CODE_THING = 'code|function|script|program|regex(?:p)?|regular expression|sql|quer(?:y|ies)|api|endpoint|class|component|html|css|javascript|typescript|python|java|rust|swift|kotlin|bash|shell|macro|spreadsheet formula|excel formula|formula|unit tests?|algorithm|webpage|web page|website|app|firmware|arduino|sketch|dockerfile|json|yaml';
const WRITE_THING = 'e-?mail|letter|message|text|reply|response|memo|speech|toast|poem|song|lyrics|story|essay|article|blog(?: post)?|post|caption|tweet|thread|bio|headline|tagline|slogan|invitation|announcement|press release|newsletter|resume|cv|cover letter|job (?:description|post(?:ing)?)|product description|description|landing page copy|copy|contract|agreement|nda|proposal|pitch|summary email|statement|apology|complaint|review|script for|report|intro(?:duction)?';
const PLAN_THING = 'plan|roadmap|itinerary|schedule|timetable|agenda|checklist|strategy|budget|outline|curriculum|syllabus|routine|meal plan|workout|business plan|launch plan|marketing plan|timeline|project plan|to-?do list';
const MAKE = '(?:write|create|make|build|generate|draft|prepare|design|develop|implement|put together|come up with|code|program|give(?= (?:me|us) (?:a|an|some)\\b))';
const A = '(?:\\s+(?:me|us|up|out))?\\s+(?:(?:a|an|the|some|my|our|another|one)\\s+)?(?:(?!(?:for|to|of|that|about|on|from|with|is|are|in|note|reminder)\\b)[\\w\'’+#.-]+\\s+){0,4}?';

const is = (s: string) => new RegExp(`^(?:${s})`, 'i');
const CODE = [is(`${MAKE}${A}(?:${CODE_THING})\\b`), is(`(?:a|an|some)\\s+(?:[\\w'’+#.-]+\\s+){0,3}?(?:script|function|regex|sql query|macro|formula)\\b`), is('(?:debug|refactor|implement|code|program)\\s+\\S'), is(`(?:fix|optimi[sz]e|review|test|convert|explain|improve)\\b.{0,20}\\b(?:code(?! of)|function|script|bug|query|regex|program|component)\\b`)];
const WRITE = [is('(?:write|compose|draft|rewrite|rephrase|reword|paraphrase|proofread|polish|translate|ghostwrite)\\s+\\S'), is(`(?:create|make|prepare|generate|give(?= (?:me|us) (?:a|an|some)\\b)|come up with|edit|improve)${A}(?:${WRITE_THING})\\b`), is(`(?:a|an|some)\\s+(?:[\\w'’-]+\\s+){0,3}?(?:${WRITE_THING})\\s+(?:to|for|about|that|saying|asking)\\b`), is('(?:reply|respond)\\s+to\\s+(?:this|the|my)\\b')];
const PLAN = [is(`(?:${MAKE.slice(3, -1)}|outline|map out)${A}(?:${PLAN_THING})\\b`), is(`(?:a|an)\\s+(?:[\\w'’-]+\\s+){0,3}?(?:${PLAN_THING})\\s+(?:to|for|of|that)\\b`), is('plan\\s+(?:a|an|my|our|the|out|for|how)\\b'), is('(?:outline|brainstorm|organi[sz]e|schedule|budget)\\s+(?:a|an|my|our|the|some|for|ideas|names)\\b')];

export function taskOf(text: string): TaskKind | null {
  const t = text.trim();
  if (/```/.test(t)) return 'code';
  const body = t.replace(LEAD, '').trim();
  // "I write code for a living", "Did I draft it?" and "Write-offs allowed?" aren't requests.
  if (CODE.some((r) => r.test(body))) return 'code';
  if (PLAN.some((r) => r.test(body))) return 'plan';
  if (WRITE.some((r) => r.test(body))) return 'write';
  return null;
}

const POINTS = /\b(it|this|that|them|these|those)\b/i;
const REVISE = /^(?:(?:ok(?:ay)?|now|please|great|good|nice|perfect|thanks?|can you|could you|and|but|also)[\s,!.]+)*(?:please\s+)?(?:make|turn|change|shorten|lengthen|expand|simplify|cut|trim|add|remove|drop|delete|replace|use(?! of)|include|mention|try|redo|rewrite|rephrase|reword|translate|convert|format|fix|tweak|adjust|keep|put|move|split|sign|end|start|say)\b/i;
const STYLE = /^(?:(?:a )?(?:bit|little|much|more|less|too|even)\b|(?:shorter|longer|simpler|warmer|friendlier|firmer|softer|stronger|funnier|again|(?:now )?in (?:[a-z+#]+)$|another (?:one|version|option)|try again)\b)/i;

/** "Make it shorter", "more formal", "add a closing": a change to what was just made. */
export const revises = (text: string): boolean => text.trim().split(/\s+/).length <= 25 && !/:/.test(text) && !(taskOf(text) && !POINTS.test(text)) && !(/\?$/.test(text.trim()) && !/^(can|could|would|will) you\b/i.test(text.trim())) && (REVISE.test(text.trim()) || STYLE.test(text.trim()));

/** What's being asked for, given the chat: a change to a draft is the same kind of work as the draft. */
export function taskIn(text: string, history: Turn[]): TaskKind | null {
  const asked = history.filter((t) => t.role === 'user').map((t) => t.text);
  let kind: TaskKind | null = null;
  for (const q of [...asked, text]) kind = taskOf(q) ?? (kind && revises(q) ? kind : null);
  return kind;
}

const RULES: Record<TaskKind, string[]> = {
  write: ['Write it ready to use. Only the finished text: start directly with it, with no introduction before it, no comments after it, and no alternatives unless asked.', 'Keep the greeting, paragraphs and sign-off on their own lines.'],
  plan: ['Start directly, with no introduction. Give a practical plan in order: short numbered steps, each with what to do. Count time as Day 1 or Week 1, never as calendar dates, unless the request or the notes give them. Add people or amounts only when they are known.', 'End with the one or two things the owner must decide, if any.'],
  code: ['Put all code in fenced blocks that name the language. Give complete code that runs, and handle the likely mistakes in its input.', 'Before the code, one sentence on what it does. After it, only what is needed to run it, and no question back.'],
};

/** For the Bevel's own model. It may write freely, but not make up the owner's facts. */
export function taskPrompt(kind: TaskKind, owner: string, hits: Hit[], instructions?: string, request = ''): string {
  // Told when to sign, the small model signs poems too, so it's told only for what is signed.
  const signed = /\b(e-?mail|letter|reply|message|respond)\b/i.test(request);
  return [
    `You are Bevel, a private AI assistant for ${owner}. You run on a small device they own. Do what they ask.`,
    '',
    ...RULES[kind].map((r) => `- ${r}`),
    ...(kind === 'write' ? [signed ? '- Sign it [Your name] unless told otherwise, never as Bevel.' : '- It has no signature.'] : []),
    '- Change an earlier draft in the conversation when asked to, and keep everything else in it the same.',
    ...(kind === 'code' ? [] : ['- Never make up names, dates, numbers, prices, events, experience or anything else about the owner. Where one is needed and not given, write it in square brackets, like [date] or [name].']),
    ...(hits.length ? ['- The owner’s notes below are background. Use only what fits the request, and leave out the rest. No source numbers.'] : []),
    '- Reply in the language of the request, unless it asks for another.',
    ...(instructions ? ['', 'Notes from the owner:', instructions.trim()] : []),
    ...(hits.length ? ['', 'The owner’s notes:', hits.map((h) => `${h.chunk.title}${h.chunk.heading ? ` — ${h.chunk.heading}` : ''}\n${h.chunk.text}`).join('\n\n')] : []),
  ].join('\n');
}

/** For an advanced model, which is told nothing about the owner. */
export const taskInstructions = (kind: TaskKind): string =>
  [...RULES[kind], 'Never make up facts about the person. Where one is needed and not given, write it in square brackets, like [date].', 'Reply in the language of the request. Use plain Markdown, with no tables.', ...(kind === 'plan' ? ['Search the web only for facts the plan depends on, and cite them.'] : [])].join(' ');

/** Made from the request alone, so notes would only stray in. */
const ALONE = /\b(poems?|songs?|lyrics|haikus?|limericks?|jokes?|riddles?|short story|bedtime story|translate|proofread|rephrase|reword|paraphrase|regex)\b/i;
export const usesNotes = (request: string): boolean => !ALONE.test(request) || /\bmy (notes?|library)\b/i.test(request);

/** Notes close enough to the request to help with it. */
export const helpful = (hits: Hit[], request = ''): Hit[] => (usesNotes(request) ? hits : []).filter((h) => (h.similarity ?? 0) >= 0.55).slice(0, 4);
