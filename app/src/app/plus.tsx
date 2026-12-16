import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useCallback, useState } from 'react';
import { AppState, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PlanInfo } from '../api/protocol';
import { useDevice } from '../state/device';
import { BackIcon } from '../ui/Icons';
import { Button, Card, IconButton, Notice } from '../ui/kit';
import { fonts, makeStyles, useColors, useType } from '../ui/theme';

/** What Bevel Plus adds, reached from the choice that needs it. Paying happens on the web page it opens. */
export default function Plus() {
  const colors = useColors();
  const styles = useStyles();
  const type = useType();
  const params = useLocalSearchParams<{ for?: string }>();
  const { client } = useDevice();
  const insets = useSafeAreaInsets();
  const [plan, setPlan] = useState<PlanInfo | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // Paying happens in the browser, so look again on coming back and while a payment settles.
  useFocusEffect(
    useCallback(() => {
      let on = true;
      const look = () =>
        client
          ?.plan()
          .then((p) => on && setPlan(p))
          .catch(() => {});
      void look();
      const sub = AppState.addEventListener('change', (st) => void (st === 'active' && look()));
      const timer = setInterval(() => AppState.currentState === 'active' && void look(), 6000);
      return () => {
        on = false;
        sub.remove();
        clearInterval(timer);
      };
    }, [client]),
  );

  const openPage = async (get: () => Promise<{ url: string }>) => {
    setBusy(true);
    setNote(null);
    try {
      // Inside the app, so closing the page comes straight back here.
      await WebBrowser.openBrowserAsync((await get()).url, { toolbarColor: colors.bg, controlsColor: colors.accentText, dismissButtonStyle: 'close' });
      void client?.plan().then(setPlan).catch(() => {});
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'That didn’t work.');
    }
    setBusy(false);
  };

  const a = plan?.account;
  const has = a?.plan === 'plus';
  const b = a?.billing;
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <IconButton label="Back" onPress={back}>
          <BackIcon />
        </IconButton>
        <Text style={styles.title} accessibilityRole="header">
          Bevel Plus
        </Text>
        <View style={{ width: 44 }} />
      </View>
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: insets.bottom + 24 }]}>
        <Text style={styles.lead}>{has ? 'You have Bevel Plus.' : params.for === 'web' ? 'More web searches, with Bevel Plus' : 'Advanced AI models, with Bevel Plus'}</Text>
        <Text style={type.small}>For questions, writing, plans and code that need more than your Bevel’s own model. Your library stays on your Bevel.</Text>
        <Card>
          <Line title="Advanced AI answers" detail="Bevel gets help from OpenAI or Claude, using what it knows about you without saying who you are" />
          <Line title="More web searches" detail="Ten times what’s included" />
          <Line title="Nothing to set up" detail="No accounts and no keys" />
        </Card>
        <Card>
          <Text style={styles.cardTitle}>What leaves your Bevel</Text>
          <Text style={type.small}>Your request, and only the passages of your notes it needs, with names hidden. Health, money and family notes only if you say so. You can open any answer to see what was shared. It all passes through Bevel’s server, which counts them and keeps none, to the provider that answers. The rest of your library and chats stay on your Bevel and phone.</Text>
        </Card>
        {!has && b?.price ? (
          <Text style={styles.price}>
            {new Intl.NumberFormat(undefined, { style: 'currency', currency: b.price.currency.toUpperCase(), minimumFractionDigits: b.price.amount % 100 ? 2 : 0 }).format(b.price.amount / 100)}
            <Text style={type.small}> a {b.price.interval} · cancel any time</Text>
          </Text>
        ) : null}
        {b?.available && b.test ? <Notice>Test mode: no real money moves. Use the test card 4242 4242 4242 4242, any future date and any CVC. Don’t enter a real card.</Notice> : null}
        {b?.pastDue ? <Notice tone="error">Your last payment didn’t go through. Update your card to keep Bevel Plus.</Notice> : null}
        {has && b?.endsAt ? <Text style={type.small}>Cancelled. It works until {day(b.endsAt)}.</Text> : has && b?.subscribed && b.renewsAt ? <Text style={type.small}>Renews on {day(b.renewsAt)}.</Text> : null}
        {!has && b?.pending ? <Text style={type.small}>Waiting for your payment. If you closed the page, tap below to open it again.</Text> : null}
        {note ? <Notice>{note}</Notice> : null}
        {has ? (
          <Button label={params.for ? 'Back to your question' : 'Done'} onPress={back} />
        ) : (
          <>
            <Button label={busy ? 'Opening…' : 'Get Bevel Plus'} disabled={busy || !a || b?.subscribed} onPress={() => void openPage(() => client!.checkout())} />
            <Button label="Not now" variant="ghost" onPress={back} />
          </>
        )}
        {b?.subscribed ? <Button label="Manage or cancel" variant="ghost" disabled={busy} onPress={() => void openPage(() => client!.billingPortal())} /> : null}
        {plan && !a ? <Text style={type.small}>Bevel’s service can’t be reached right now.</Text> : null}
      </ScrollView>
    </View>
  );
}

function Line({ title, detail }: { title: string; detail: string }) {
  const styles = useStyles();
  const type = useType();
  return (
    <View style={{ gap: 2 }}>
      <Text style={styles.cardTitle}>{title}</Text>
      <Text style={type.small}>{detail}</Text>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, textAlign: 'center', fontFamily: fonts.semibold, fontSize: 16, color: colors.text },
  body: { padding: 20, gap: 16 },
  price: { fontFamily: fonts.semibold, fontSize: 22, color: colors.text },
  lead: { fontFamily: fonts.semibold, fontSize: 22, lineHeight: 28, color: colors.text },
  cardTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
}));
