import { DATA_CATEGORIES, type DataCategory, type PrivacyLevel } from '../api/protocol';

/** What each My Data category holds, in the owner's words (docs/MYDATA.md). */
const ABOUT: Record<DataCategory, string> = {
  memory: 'Facts about you that Bevel remembers from your chats, once you say so.',
  knowledge: 'Your ideas, research, decisions, meeting notes and what you’ve learned.',
  identity: 'Passport, licences, ID numbers, addresses and dates that prove who you are.',
  work: 'Your CV, employers, projects, courses and certificates.',
  money: 'Accounts, cards, insurance, tax, subscriptions and budgets.',
  health: 'Conditions, allergies, medications, doctors and results.',
  travel: 'Your car, licences, loyalty numbers, trips and travel preferences.',
  media: 'Photos, scans and recordings you keep.',
  passwords: 'Logins Bevel keeps and uses for you, without sharing the password.',
};

/** What the privacy level means for the owner. */
const PRIVACY: Record<PrivacyLevel, string> = {
  normal: 'Used in answers. Advanced AI gets only the passages a request needs, with names hidden, and the answer shows what was shared.',
  personal: 'Used in answers. Shared with Advanced AI only when a request needs it, with names hidden, and the answer shows what was shared.',
  sensitive: 'Private. Never sent outside your Bevel unless you say so for that request, and hidden on screen until you tap.',
  secret: 'Never in answers, never sent anywhere.',
};

export function categoryInfo(id: DataCategory) {
  const c = DATA_CATEGORIES.find((x) => x.id === id) ?? DATA_CATEGORIES[1];
  return { ...c, about: ABOUT[c.id], privacyNote: PRIVACY[c.privacy] };
}

export function categoryName(id: DataCategory): string {
  return categoryInfo(id).name;
}

/** Text from these categories is covered until the owner taps. */
export function hiddenOnScreen(id: DataCategory): boolean {
  return categoryInfo(id).privacy === 'sensitive';
}

/** Categories a note or file can go in now. Passwords arrive with the password manager. */
export const PLACEABLE = DATA_CATEGORIES.filter((c) => c.privacy !== 'secret');

export const isCategoryId = (v: unknown): v is DataCategory => typeof v === 'string' && DATA_CATEGORIES.some((c) => c.id === v);
