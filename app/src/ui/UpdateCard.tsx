import { useState } from 'react';
import { Text, View } from 'react-native';
import type { UpdateCheck } from '../api/protocol';
import { useDevice } from '../state/device';
import { Button, Card, Eyebrow, Notice } from './kit';
import { fonts, makeStyles, useType } from './theme';

/** "Check for updates" → "Version 1.1.0 is ready" → "Install". New knowledge arrives over the internet. */
export function UpdateCard() {
  const styles = useStyles();
  const type = useType();
  const { client, info, refresh } = useDevice();
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [state, setState] = useState<'idle' | 'checking' | 'installing' | 'rolling'>('idle');
  const [error, setError] = useState<string | null>(null);
  const pack = info?.pack ?? null;

  const run = async () => {
    if (!client) return;
    setError(null);
    try {
      if (check?.status === 'available') {
        setState('installing');
        const previous = check.installed;
        const result = await client.applyUpdate();
        setCheck({ status: 'up-to-date', installed: result.installed, latest: result.installed, notes: null, checkedAt: new Date().toISOString(), detail: null, previous, signedBy: result.signedBy ?? null });
        await refresh();
      } else {
        setState('checking');
        setCheck(await client.checkUpdates());
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work.');
    } finally {
      setState('idle');
    }
  };

  const rollBack = async () => {
    if (!client) return;
    setError(null);
    setState('rolling');
    try {
      const from = pack?.version ?? null;
      const result = await client.rollbackUpdate();
      setCheck({ status: 'up-to-date', installed: result.installed, latest: result.installed, notes: null, checkedAt: new Date().toISOString(), detail: null, previous: from });
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t work.');
    } finally {
      setState('idle');
    }
  };

  let value: string;
  if (state === 'checking') value = 'Checking…';
  else if (state === 'rolling') value = 'Going back…';
  else if (state === 'installing') value = 'Installing…';
  else if (!check) value = pack ? `Version ${pack.version}` : 'Nothing installed';
  else if (check.status === 'up-to-date') value = `Up to date · ${check.installed ?? pack?.version ?? ''}`;
  else if (check.status === 'available') value = `Version ${check.latest} is ready`;
  else value = check.detail ?? 'Updates aren’t available.';

  return (
    <View style={{ gap: 10 }}>
      <Card style={styles.card}>
        <View style={{ flex: 1, gap: 4 }}>
          <Eyebrow>Updates</Eyebrow>
          <Text style={check?.status === 'unavailable' ? type.small : styles.value}>{value}</Text>
          {check?.status === 'available' && check.notes ? <Text style={type.small}>{check.notes}</Text> : null}
          {check?.status === 'available' && check.signedBy ? <Text style={type.small}>✓ Signed by {check.signedBy}</Text> : null}
          {check?.status === 'available' && check.unsigned ? <Text style={type.small}>Unsigned · allowed on a test computer only</Text> : null}
          {state === 'installing' ? <Text style={type.small}>Your Bevel installs the new knowledge, then keeps answering.</Text> : null}
        </View>
        <Button
          label={check?.status === 'available' ? 'Install' : 'Check for updates'}
          variant={check?.status === 'available' ? 'primary' : 'secondary'}
          loading={state !== 'idle'}
          disabled={!client || !pack}
          onPress={run}
        />
      </Card>
      {check?.previous && state === 'idle' ? (
        <Button label={`Go back to version ${check.previous}`} variant="ghost" onPress={() => void rollBack()} />
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 16 },
  value: { fontFamily: fonts.medium, fontSize: 16, color: colors.text },
}));
