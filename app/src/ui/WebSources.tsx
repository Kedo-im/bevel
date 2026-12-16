import * as Linking from 'expo-linking';
import { useState } from 'react';
import { Image, Pressable, Text, View } from 'react-native';
import type { Source } from '../api/protocol';
import { fonts, makeStyles, radius } from './theme';

const siteOf = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
const open = (url: string) => void Linking.openURL(url).catch(() => {});

/** Web pages, kept small: their icons in a row. A tap lists them, and a tap there opens the page. */
export function WebSources({ sources }: { sources: Source[] }) {
  const styles = useStyles();
  const [shown, setShown] = useState(false);
  const list = sources.filter((s) => s.url && /^https?:\/\//.test(s.url));
  if (!list.length) return null;
  const sites = [...new Map(list.map((s) => [siteOf(s.url as string), s])).values()].slice(0, 4);
  return (
    <View style={{ gap: 2 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: shown }}
        accessibilityLabel={`${list.length} web ${list.length === 1 ? 'source' : 'sources'}`}
        onPress={() => setShown(!shown)}
        style={({ pressed }) => [styles.pill, pressed && { opacity: 0.7 }]}
      >
        <View style={styles.icons}>
          {sites.map((s, i) => (
            <View key={s.n} style={[i > 0 && { marginLeft: -6 }, { zIndex: sites.length - i }]}>
              <SiteIcon source={s} />
            </View>
          ))}
        </View>
        <Text style={styles.pillText}>Sources</Text>
      </Pressable>
      {shown
        ? list.map((s) => (
            <Pressable key={s.n} accessibilityRole="link" accessibilityLabel={`${s.title}, ${siteOf(s.url as string)}`} onPress={() => open(s.url as string)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
              <SiteIcon source={s} />
              <Text style={styles.rowTitle} numberOfLines={1}>
                {s.title}
              </Text>
              <Text style={styles.rowSite} numberOfLines={1}>
                {siteOf(s.url as string)}
              </Text>
            </Pressable>
          ))
        : null}
    </View>
  );
}

/** The site's icon, or its first letter. */
function SiteIcon({ source }: { source: Source }) {
  const styles = useStyles();
  const [bad, setBad] = useState(false);
  return (
    <View style={styles.icon}>
      {source.icon && /^data:image\/(png|jpeg|gif|webp);base64,/.test(source.icon) && !bad ? (
        <Image source={{ uri: source.icon }} style={styles.image} onError={() => setBad(true)} accessible={false} />
      ) : (
        <Text style={styles.letter}>{siteOf(source.url ?? '').replace(/^([a-z]{2})\.(?=wikipedia)/, '')[0]?.toUpperCase()}</Text>
      )}
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  pill: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingRight: 12 },
  icons: { flexDirection: 'row' },
  icon: { width: 24, height: 24, borderRadius: 12, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.border, borderWidth: 2, borderColor: colors.bg },
  image: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff' },
  letter: { fontFamily: fonts.semibold, fontSize: 10, color: colors.text },
  pillText: { fontFamily: fonts.medium, fontSize: 13, color: colors.textSecondary },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, borderRadius: radius.sm },
  rowTitle: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.text },
  rowSite: { maxWidth: 120, fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
}));
