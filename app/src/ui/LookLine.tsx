import { ActivityIndicator, Text, TextInput, View } from 'react-native';
import type { ClarifyAnswer } from '../api/clarify';
import type { BriefNeed, ClarifyQuestion, HiddenName, LookupBrief, LookupPlan, TaskKind } from '../api/protocol';
import type { TimelineItem } from '../state/conversations';
import { AskCard } from './AskCard';
import { StepLine, Timeline } from './Steps';
import { Button } from './kit';
import { fonts, makeStyles, radius, useColors, useType } from './theme';

/** Where a "Look further" is, shown in the chat where its answer will appear. */
export interface Look {
  /** The message it fills in. */
  key: string;
  question: string;
  /** ask: the question is open, so Bevel asks first. preparing: Bevel finds what Advanced AI needs. Then planning → soon (a moment to cancel) → running; or planning → confirm when the words look private. */
  stage: 'ask' | 'preparing' | 'planning' | 'soon' | 'confirm' | 'running';
  query: string;
  plan: LookupPlan | null;
  /** Services already tried for this question, and what the last one said. */
  tried: string[];
  note?: string;
  /** What to ask, and whether it's before an answer from the library or before looking further. */
  ask?: ClarifyQuestion[];
  answers?: (ClarifyAnswer | null)[];
  before?: 'answer' | 'look';
  previous?: string;
  prefer?: 'web' | 'ai';
  /** What Bevel found, then the lines shared. */
  brief?: LookupBrief;
  /** What Bevel has done so far, shown as it goes: finished lines, a note, the line it's on. */
  timeline?: TimelineItem[];
  steps?: string[];
  /** When the current line started. */
  since?: number;
  /** Asking whether private notes may be used. */
  asksPrivate?: boolean;
  /** What Bevel is asking the owner for, when it isn't in the library. */
  needs?: BriefNeed[];
  told?: { question: string; text: string }[];
  context?: string[];
  names?: HiddenName[];
  /** Something to make, and the draft it changes. */
  task?: TaskKind;
  draft?: string;
}

/** One line in the chat, with a Cancel until the words are sent. Private-looking words wait for a tap. */
export function LookLine({ look, onAnswers, onPlus, onQuery, onSend, onCancel }: { look: Look; onAnswers: (a: (ClarifyAnswer | null)[]) => void; onPlus: (id: 'web' | 'ai') => void; onQuery: (q: string) => void; onSend: () => void; onCancel: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const to = look.plan?.destinations[0];
  const name = to?.name ?? 'the web';
  const ai = to?.kind === 'ai';
  if (look.stage === 'ask') return <AskCard questions={look.ask ?? []} answers={look.answers ?? []} onAnswers={onAnswers} onPlus={onPlus} onCancel={onCancel} />;
  if (look.stage === 'confirm') {
    return (
      <View style={styles.confirm}>
        <Text style={type.small}>
          {look.note ? `${look.note} ` : ''}
          {look.plan?.personal ? 'Only you may know this. ' : ''}
          {look.plan?.check.length ? `Check: ${look.plan.check.join(', ')}. ` : ''}
          {ai ? `Ask Advanced AI?${money(to.cost) ? ` About ${money(to.cost)}.` : ''}` : `Send these words to ${name}?`}
        </Text>
        <TextInput value={look.query} onChangeText={onQuery} accessibilityLabel="Words to send" maxLength={look.task ? 4000 : ai ? 600 : 150} multiline style={styles.input} />
        <View style={styles.buttons}>
          <Button label={ai ? 'Ask' : 'Search'} variant="secondary" style={{ flex: 1 }} disabled={!look.query.trim()} onPress={onSend} />
          <Button label="Cancel" variant="ghost" onPress={onCancel} />
        </View>
      </View>
    );
  }
  if (look.steps?.length || look.timeline?.length) {
    return (
      <View style={{ gap: 10 }}>
        <Timeline items={look.timeline ?? []} />
        {look.steps?.length ? (
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <StepLine phase={{ title: look.steps[look.steps.length - 1], steps: look.steps }} active since={look.since} />
            </View>
            {look.stage !== 'running' ? (
              <Text style={styles.cancel} accessibilityRole="button" onPress={onCancel} suppressHighlighting>
                Cancel
              </Text>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View style={styles.line} accessibilityLiveRegion="polite">
      <ActivityIndicator size="small" color={colors.accentText} />
      <Text style={styles.text}>
        {look.note ? `${look.note} ` : ''}
        {look.stage === 'planning' ? (look.before === 'answer' || look.prefer === 'ai' ? 'Thinking…' : 'Looking further…') : ai ? 'Working on it…' : `Searching ${name} for “${look.query}”…`}
      </Text>
      {look.stage !== 'running' ? (
        <Text style={styles.cancel} accessibilityRole="button" onPress={onCancel} suppressHighlighting>
          Cancel
        </Text>
      ) : null}
    </View>
  );
}

/** "3¢", "$1.20". Nothing when it's included or under a cent. */
export function money(dollars: number): string {
  return dollars < 0.01 ? '' : dollars < 1 ? `${Math.round(dollars * 100)}¢` : `$${dollars.toFixed(2)}`;
}

const useStyles = makeStyles((colors) => ({
  line: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  text: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.textSecondary },
  cancel: { fontFamily: fonts.semibold, fontSize: 14, color: colors.accentText, paddingVertical: 12, paddingHorizontal: 8 },
  confirm: { gap: 10 },
  input: { minHeight: 48, paddingHorizontal: 14, paddingVertical: 10, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, color: colors.text, fontFamily: fonts.regular, fontSize: 16 },
  buttons: { flexDirection: 'row', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
}));
