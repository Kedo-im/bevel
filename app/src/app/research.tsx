import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ResearchFindings, ResearchPlan, ResearchSaved } from '../api/protocol';
import { useDevice } from '../state/device';
import { plural } from '../ui/format';
import { BackIcon, CloseIcon } from '../ui/Icons';
import { dismissOnScroll, keyboardBehavior } from '../ui/keyboard';
import { Button, Card, Eyebrow, IconButton, Notice } from '../ui/kit';
import { fonts, makeStyles, radius, useColors, useType } from '../ui/theme';

type Step = 'topic' | 'plan' | 'searching' | 'pages' | 'saving' | 'done';

/**
 * Deep research: Bevel learns a topic from the web. Nothing is searched until the owner has
 * seen the searches and where they go; only the pages they keep go into the library.
 */
export default function Research() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, client, refresh } = useDevice();
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('topic');
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<ResearchPlan | null>(null);
  const [queries, setQueries] = useState<string[]>([]);
  const [findings, setFindings] = useState<ResearchFindings | null>(null);
  const [keep, setKeep] = useState<Set<string>>(new Set());
  const [report, setReport] = useState(true);
  const [result, setResult] = useState<ResearchSaved | null>(null);

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/library'));

  const makePlan = async () => {
    if (!client || !topic.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const p = await client.researchPlan(topic.trim());
      setPlan(p);
      setQueries(p.queries);
      setStep('plan');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bevel couldn’t plan that.');
    } finally {
      setBusy(false);
    }
  };

  const search = async () => {
    if (!client || !plan) return;
    setStep('searching');
    setError(null);
    try {
      const f = await client.researchRun(plan.id, queries);
      setFindings(f);
      setKeep(new Set(f.pages.map((p) => p.id)));
      setStep('pages');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The search didn’t work.');
      setStep('plan');
    }
  };

  const save = async () => {
    if (!client || !plan) return;
    setStep('saving');
    setError(null);
    try {
      setResult(await client.researchSave(plan.id, [...keep], report));
      void refresh();
      setStep('done');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t add the pages.');
      setStep('pages');
    }
  };

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={keyboardBehavior}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          Learn a topic
        </Text>
        <View style={{ width: 44 }} />
      </View>

      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled" keyboardDismissMode={dismissOnScroll}>
        {error ? <Notice tone="error">{error}</Notice> : null}

        {step === 'topic' ? (
          <>
            <Text style={type.body}>Bevel searches the web, reads the best pages, and keeps the ones you choose in your library, with their sources.</Text>
            <TextInput
              value={topic}
              onChangeText={setTopic}
              placeholder="For example: the basics of electrical circuits"
              placeholderTextColor={colors.textMuted}
              accessibilityLabel="Topic"
              style={styles.input}
              multiline
              autoFocus
              maxLength={300}
            />
            <Text style={[type.small, { color: colors.textMuted }]}>You’ll see the searches before anything is sent.</Text>
            <Button label="Plan the research" loading={busy} disabled={!topic.trim()} onPress={() => void makePlan()} />
          </>
        ) : null}

        {step === 'plan' && plan ? (
          <>
            <Eyebrow>Searches</Eyebrow>
            <Card style={styles.list}>
              {queries.map((q, i) => (
                <View key={`${q}-${i}`} style={[styles.row, i > 0 && styles.divider]}>
                  <Text style={styles.query}>{q}</Text>
                  {queries.length > 1 ? (
                    <IconButton label={`Remove “${q}”`} onPress={() => setQueries(queries.filter((_, j) => j !== i))}>
                      <CloseIcon size={18} color={colors.textMuted} />
                    </IconButton>
                  ) : null}
                </View>
              ))}
            </Card>
            <Notice>
              These searches go to {plan.provider.name} ({plan.provider.sendsTo}), and Bevel reads the pages it finds. Nothing from your library or your chats is sent.
            </Notice>
            <Button label={`Search ${plan.provider.name}`} onPress={() => void search()} />
            <Button label="Change the topic" variant="ghost" onPress={() => setStep('topic')} />
          </>
        ) : null}

        {step === 'searching' || step === 'saving' ? (
          <View style={styles.busy} accessibilityLiveRegion="polite">
            <ActivityIndicator color={colors.accentText} />
            <Text style={type.small}>{step === 'searching' ? 'Searching and reading pages… this can take a minute.' : report ? 'Adding the pages and writing the report…' : 'Adding the pages…'}</Text>
          </View>
        ) : null}

        {step === 'pages' && findings ? (
          <>
            {!findings.pages.length ? (
              <Notice>No readable pages came back. Try other searches.</Notice>
            ) : (
              <>
                <Text style={type.small}>Keep the pages that are useful. They become a topic in your library, and Bevel answers from them with their sources.</Text>
                <Card style={styles.list}>
                  {findings.pages.map((p, i) => {
                    const on = keep.has(p.id);
                    return (
                      <Pressable
                        key={p.id}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on }}
                        onPress={() => {
                          const next = new Set(keep);
                          if (on) next.delete(p.id);
                          else next.add(p.id);
                          setKeep(next);
                        }}
                        style={[styles.page, i > 0 && styles.divider]}
                      >
                        <View style={[styles.box, on && styles.boxOn]}>{on ? <Text style={styles.tick}>✓</Text> : null}</View>
                        <View style={{ flex: 1, gap: 3 }}>
                          <Text style={styles.pageTitle}>{p.title}</Text>
                          <Text style={styles.pageMeta}>
                            {p.site} · {Math.round(p.chars / 1000)}k characters
                          </Text>
                          <Text style={styles.preview} numberOfLines={3}>
                            {p.preview}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}
                </Card>
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: report }} onPress={() => setReport(!report)} style={styles.option}>
                  <View style={[styles.box, report && styles.boxOn]}>{report ? <Text style={styles.tick}>✓</Text> : null}</View>
                  <Text style={[type.body, { flex: 1 }]}>Also write a short report from these pages</Text>
                </Pressable>
                <Button label={`Add ${plural(keep.size, 'page')} to library`} disabled={!keep.size} onPress={() => void save()} />
              </>
            )}
            {findings.problems.length ? <Text style={[type.small, { color: colors.textMuted }]}>{plural(findings.problems.length, 'search or page')} couldn’t be read.</Text> : null}
            <Button label="Search again" variant="ghost" onPress={() => setStep('plan')} />
          </>
        ) : null}

        {step === 'done' && result ? (
          <>
            <Text style={type.heading}>Added to your library</Text>
            <Text style={type.body}>
              {plural(result.pages, 'page')} in “{result.collection.name}”{result.report ? ', with a report' : ''}. Bevel now answers from them and cites them.
            </Text>
            {result.report ? <Text style={type.small}>The report is written by your Bevel from those pages. Open it to check it; you can edit it like a note.</Text> : null}
            <Button label="Open your library" onPress={() => router.replace('/library')} />
          </>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const useStyles = makeStyles((colors) => ({
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 14 },
  input: {
    minHeight: 80,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 16,
    textAlignVertical: 'top',
  },
  list: { padding: 4, gap: 0 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingLeft: 14 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
  query: { flex: 1, fontFamily: fonts.medium, fontSize: 15, color: colors.text, paddingVertical: 10 },
  busy: { alignItems: 'center', gap: 12, paddingVertical: 40 },
  page: { flexDirection: 'row', gap: 12, padding: 14, alignItems: 'flex-start' },
  pageTitle: { fontFamily: fonts.medium, fontSize: 15, color: colors.text },
  pageMeta: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  preview: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18, color: colors.textSecondary },
  option: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 },
  box: { width: 24, height: 24, borderRadius: 6, borderWidth: 1.5, borderColor: colors.borderStrong, alignItems: 'center', justifyContent: 'center', marginTop: 2 },
  boxOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  tick: { color: colors.ink, fontFamily: fonts.semibold, fontSize: 14 },
}));
