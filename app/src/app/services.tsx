import { Redirect, router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PlanInfo, ServiceInfo, ServiceUpdate } from '../api/protocol';
import { useDevice } from '../state/device';
import { aiAuto, setAiAuto } from '../state/storage';
import { confirm } from '../ui/confirm';
import { BackIcon, GlobeIcon } from '../ui/Icons';
import { dismissOnScroll, keyboardBehavior } from '../ui/keyboard';
import { Button, Card, IconButton, Notice, StatusLine } from '../ui/kit';
import { fonts, makeStyles, radius, useColors, useType } from '../ui/theme';

/** Services Bevel may ask when its library isn't enough. The owner's own keys, kept encrypted on the Bevel. */
export default function Services() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const { ready, saved, client, info } = useDevice();
  const insets = useSafeAreaInsets();
  const [list, setList] = useState<ServiceInfo[] | null>(null);
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [advanced, setAdvanced] = useState(false);
  const [auto, setAuto] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [key, setKey] = useState('');
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      void aiAuto().then(setAuto);
      client
        ?.services()
        .then(setList)
        .catch((err: Error) => setError(err.message));
      client
        ?.plan()
        .then(setPlan)
        .catch(() => {});
    }, [client]),
  );

  if (!ready) return <View style={styles.fill} />;
  if (!saved) return <Redirect href="/pair" />;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const locked = info?.vault !== 'unlocked';

  const edit = (s: ServiceInfo) => {
    setError(null);
    setKey('');
    setLimit(s.freeSearches ? String(searches(s, s.limit)) : String(s.limit));
    setEditing(s.id);
  };

  const run = async (fn: () => Promise<ServiceInfo[]>) => {
    setBusy(true);
    setError(null);
    try {
      setList(await fn());
      setEditing(null);
      setKey('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work.');
    } finally {
      setBusy(false);
    }
  };

  const save = (s: ServiceInfo) => {
    const update: ServiceUpdate = { limit: s.freeSearches ? Number(limit) * s.perSearch : Number(limit) };
    if (key.trim()) update.key = key.trim();
    void run(() => (client as NonNullable<typeof client>).setService(s.id, update));
  };

  const remove = async (s: ServiceInfo) => {
    if (!client || !(await confirm(`Remove ${s.name}?`, 'Its key is deleted from your Bevel.', 'Remove'))) return;
    void run(() => client.removeService(s.id));
  };

  const limitOk = (s: ServiceInfo) => limit.trim() !== '' && Number(limit) >= 0 && Number(limit) * (s.freeSearches ? s.perSearch : 1) <= 1000;

  return (
    <KeyboardAvoidingView style={styles.fill} behavior={keyboardBehavior}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          Your plan
        </Text>
        <View style={{ width: 44 }} />
      </View>
      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]} keyboardShouldPersistTaps="handled" keyboardDismissMode={dismissOnScroll}>
        <Text style={type.small}>When your library or your Bevel’s own model isn’t enough, Bevel can search the web or ask an advanced AI model. It shares only the passages of your notes that a request needs, with names hidden.</Text>
        {plan?.joined || plan?.reachable ? <PlanCard plan={plan} /> : null}
        {plan?.joined ? (
          <Text style={type.small}>{list?.find((s) => s.id === 'bevel-search')?.privacy}</Text>
        ) : null}
        {plan?.account?.plan === 'plus' ? <Text style={type.small}>{list?.find((s) => s.id === 'bevel-ai')?.privacy}</Text> : null}
        {plan?.account?.plan === 'plus' ? (
          <Card>
            <Text style={styles.label}>Advanced AI</Text>
            <Text style={type.small}>{auto ? 'Bevel uses it when a request needs it. It shares only passages of your notes that it needs, with names hidden, and asks before using private notes.' : 'Bevel asks you each time.'}</Text>
            <Button label={auto ? 'Ask me each time' : 'Use it when it helps'} variant="secondary" onPress={() => void setAiAuto(!auto).then(() => setAuto(!auto))} />
          </Card>
        ) : null}
        <Button label={advanced ? 'Hide advanced' : 'Advanced: use your own keys'} variant="ghost" onPress={() => setAdvanced(!advanced)} />
        {advanced ? <Text style={type.small}>Your own keys go straight to the provider, not through Bevel, and are used instead of Bevel’s. AI models cost a little each time, so the price shows before you choose.</Text> : null}
        {advanced && locked ? <Notice>Turn on Library protection in Settings first, so keys are kept encrypted.</Notice> : null}
        {error && !editing ? <Notice tone="error">{error}</Notice> : null}
        {!list && !error ? <ActivityIndicator color={colors.accentText} style={{ marginTop: 30 }} /> : null}
        {(advanced ? (list ?? []) : []).filter((s) => s.keyUrl).map((s) => (
          <Card key={s.id}>
            <StatusLine icon={<GlobeIcon size={20} color={s.connected ? colors.accentText : colors.textMuted} />} title={s.name} active={s.connected}>
              {s.connected ? (s.keyUrl ? `Connected · key ${s.keyHint}` : 'Ready · for general knowledge') : s.price}
            </StatusLine>
            <Text style={type.small}>{s.privacy}</Text>
            {s.connected && s.keyUrl ? (
              <Text style={type.small}>
                {s.freeSearches ? `${searches(s, s.spent)} searches this month · stops at ${searches(s, s.limit)}${s.limit <= s.freeSearches * s.perSearch ? ', all free' : ''}` : `About $${s.spent.toFixed(2)} spent this month · stops at $${s.limit.toFixed(2)}`}
              </Text>
            ) : null}
            {editing === s.id ? (
              <View style={{ gap: 10 }}>
                <TextInput
                  value={key}
                  onChangeText={setKey}
                  placeholder={s.connected ? 'New API key (optional)' : 'Paste your API key'}
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  accessibilityLabel="API key"
                  style={styles.input}
                />
                <Text style={styles.label}>{s.freeSearches ? 'Stop after this many searches a month' : 'Stop after this many dollars a month'}</Text>
                <TextInput value={limit} onChangeText={setLimit} keyboardType="decimal-pad" placeholderTextColor={colors.textMuted} accessibilityLabel={s.freeSearches ? 'Stop after this many searches a month' : 'Stop after this many dollars a month'} style={styles.input} />
                <Text style={[type.small, s.freeSearches && Number(limit) > s.freeSearches ? { color: colors.accentText } : null]}>
                  {s.freeSearches
                    ? Number(limit) > s.freeSearches
                      ? `Over ${s.freeSearches.toLocaleString()} a month, ${s.name} charges about $${s.perSearch * 1000} for every 1,000 searches.`
                      : `Within ${s.name}’s free amount, so this shouldn’t cost you anything. Other apps using the same key count too.`
                    : `This is a cap, not a fee: you pay ${s.name} only for what you use. Bevel counts by its own estimate, so set a limit in your ${s.name} account too.`}
                </Text>
                {error ? <Notice tone="error">{error}</Notice> : null}
                <Button label="Save" loading={busy} disabled={!limitOk(s) || (!s.connected && key.trim().length < 8)} onPress={() => save(s)} />
                {!s.connected ? <Button label="Get a key" variant="secondary" onPress={() => void Linking.openURL(s.keyUrl as string).catch(() => {})} /> : null}
                <Button label="Cancel" variant="ghost" onPress={() => setEditing(null)} />
              </View>
            ) : s.keyUrl ? (
              <View style={styles.buttons}>
                <Button label={s.connected ? 'Change' : 'Connect'} variant="secondary" style={{ flex: 1 }} disabled={locked} onPress={() => edit(s)} />
                {s.connected ? <Button label="Remove" variant="ghost" disabled={busy} onPress={() => void remove(s)} /> : null}
              </View>
            ) : null}
          </Card>
        ))}
        {advanced ? <Text style={[type.small, { textAlign: 'center' }]}>Prices and privacy terms were checked on 30 November 2026. They can change.</Text> : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

/** What's included, how much is left, and when it starts over. */
function PlanCard({ plan }: { plan: PlanInfo }) {
  const colors = useColors();
  const type = useType();
  const a = plan.account;
  if (!a) {
    return (
      <Card>
        <StatusLine icon={<GlobeIcon size={20} color={colors.textMuted} />} title="Bevel’s service">
          Can’t be reached right now. Your library, your Bevel’s own model and Wikipedia still work.
        </StatusLine>
      </Card>
    );
  }
  const used = Math.min(a.used.search, a.limit.search);
  const resets = new Date(a.resetsAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
  return (
    <Card>
      <StatusLine icon={<GlobeIcon size={20} color={colors.accentText} />} title={a.plan === 'plus' ? 'Bevel Plus' : 'Included with your Bevel'} active>
        {a.plan === 'plus' ? 'Advanced AI and web search' : 'Web search'}
      </StatusLine>
      {a.limit.ai ? <Meter text={a.available.ai || a.used.ai >= a.limit.ai ? `${Math.min(a.used.ai, a.limit.ai)} of ${a.limit.ai} advanced AI answers used` : 'Advanced AI isn’t available right now'} used={a.used.ai} limit={a.limit.ai} /> : null}
      <Meter text={a.available.search || used >= a.limit.search ? `${used} of ${a.limit.search} web searches used` : 'Web search isn’t available right now'} used={used} limit={a.limit.search} />
      <Text style={type.small}>Starts over on {resets}.</Text>
      {a.plan === 'plus' ? <Button label="Manage Bevel Plus" variant="secondary" onPress={() => router.push('/plus')} /> : <Button label="See Bevel Plus" variant="secondary" onPress={() => router.push('/plus')} />}
    </Card>
  );
}

function Meter({ text, used, limit }: { text: string; used: number; limit: number }) {
  const styles = useStyles();
  const type = useType();
  return (
    <View style={{ gap: 6 }}>
      <Text style={type.small}>{text}</Text>
      <View style={styles.track} accessible={false}>
        <View style={[styles.fillBar, { width: `${limit ? Math.min(100, Math.round((used / limit) * 100)) : 0}%` }]} />
      </View>
    </View>
  );
}

/** Dollars as a number of searches. */
const searches = (s: ServiceInfo, dollars: number) => Math.round(dollars / s.perSearch);

const useStyles = makeStyles((colors) => ({
  track: { height: 6, borderRadius: 3, backgroundColor: colors.border, overflow: 'hidden' },
  fillBar: { height: 6, borderRadius: 3, backgroundColor: colors.accent },
  label: { fontFamily: fonts.medium, fontSize: 14, color: colors.textSecondary },
  fill: { flex: 1, backgroundColor: colors.bg },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 16, color: colors.text, textAlign: 'center' },
  scroll: { padding: 20, gap: 16 },
  input: { minHeight: 48, paddingHorizontal: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, color: colors.text, fontFamily: fonts.regular, fontSize: 16 },
  buttons: { flexDirection: 'row', gap: 8 },
}));
