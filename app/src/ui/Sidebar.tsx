import { router, usePathname } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, Text, View, useWindowDimensions, type PressableStateCallbackType } from 'react-native';
import { listConversations, onConversationsChanged, type LocalSummary } from '../state/conversations';
import { useDevice } from '../state/device';
import { Lockup } from './Brand';
import { ChatsIcon, HomeIcon, LibraryIcon, NewChatIcon, SettingsIcon } from './Icons';
import { StatusDot } from './kit';
import { fonts, makeStyles, radius, useColors } from './theme';

/** Windows at least this wide (the desktop app, a browser) get the sidebar and a centred column. */
export const WIDE = 960;
/** The main column's widest, so lines of text stay readable. */
export const COLUMN = 880;

export function useWide(): boolean {
  return useWindowDimensions().width >= WIDE;
}

// React Native for web adds `hovered` to a Pressable's state.
type Press = PressableStateCallbackType & { hovered?: boolean };

const NAV = [
  { href: '/', label: 'Home', icon: HomeIcon, match: (p: string) => p === '/' },
  { href: '/history', label: 'Chats', icon: ChatsIcon, match: (p: string) => p === '/history' },
  { href: '/library', label: 'My Data', icon: LibraryIcon, match: (p: string) => p.startsWith('/library') },
  { href: '/device', label: 'Settings', icon: SettingsIcon, match: (p: string) => ['/device', '/services', '/vault', '/plus', '/reconnect'].includes(p) },
] as const;

/** The desktop's left column: new chat, the app's places, recent chats, and the Bevel's connection. */
export function Sidebar() {
  const colors = useColors();
  const styles = useStyles();
  const path = usePathname();
  const { saved, info, connection, finding } = useDevice();
  const [recent, setRecent] = useState<LocalSummary[]>([]);

  useEffect(() => {
    if (!saved) return;
    let live = true;
    const load = () =>
      listConversations(saved.id)
        .then((list) => live && setRecent(list.slice(0, 30)))
        .catch(() => {});
    load();
    const off = onConversationsChanged(load);
    return () => {
      live = false;
      off();
    };
  }, [saved]);

  if (!saved) return null;

  const online = connection === 'online';
  const thinking = online && info?.status === 'thinking';
  const status = online
    ? `${thinking ? 'Thinking' : 'Connected'} · Wi-Fi`
    : connection === 'connecting'
      ? 'Connecting…'
      : finding
        ? 'Looking for your Bevel…'
        : 'Can’t reach your Bevel';

  const item = (on: boolean) => ({ hovered, pressed }: Press) => [styles.item, on ? styles.itemOn : (hovered || pressed) && styles.itemHover];

  return (
    <View style={styles.side}>
      <View style={styles.top}>
        <Lockup size={20} />
      </View>
      <Pressable accessibilityRole="button" onPress={() => router.navigate('/chat/new')} style={({ hovered, pressed }: Press) => [styles.newChat, (hovered || pressed) && { opacity: 0.88 }]}>
        <NewChatIcon size={18} color={colors.ink} />
        <Text style={styles.newChatText}>New chat</Text>
      </Pressable>

      <View style={styles.nav}>
        {NAV.map((n) => {
          const on = n.match(path);
          const Icon = n.icon;
          return (
            <Pressable key={n.href} accessibilityRole="link" accessibilityState={{ selected: on }} onPress={() => router.navigate(n.href)} style={item(on)}>
              <Icon size={18} color={on ? colors.text : colors.textSecondary} />
              <Text style={[styles.itemText, on && styles.itemTextOn]}>{n.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.heading}>Recent</Text>
      <ScrollView style={styles.recent} contentContainerStyle={{ paddingBottom: 12 }}>
        {recent.length ? (
          recent.map((c) => {
            const on = path === `/chat/${c.id}`;
            return (
              <Pressable key={c.id} accessibilityRole="link" accessibilityState={{ selected: on }} onPress={() => router.navigate(`/chat/${c.id}`)} style={item(on)}>
                <Text style={[styles.chatText, on && styles.itemTextOn]} numberOfLines={1}>
                  {c.title || 'Untitled'}
                </Text>
              </Pressable>
            );
          })
        ) : (
          <Text style={styles.empty}>Your chats appear here.</Text>
        )}
      </ScrollView>

      <Pressable accessibilityRole="link" onPress={() => router.navigate('/device')} style={({ hovered }: Press) => [styles.device, hovered && styles.itemHover]}>
        <StatusDot tone={online ? (thinking ? 'busy' : 'on') : connection === 'connecting' || finding ? 'wait' : 'off'} />
        <View style={{ flex: 1 }}>
          <Text style={styles.deviceName} numberOfLines={1}>
            {saved.name}
          </Text>
          <Text style={styles.deviceStatus} numberOfLines={1}>
            {status}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

/** The main column beside the sidebar: full width on a phone, centred and limited on a desktop. */
export function MainColumn({ children }: { children: ReactNode }) {
  const wide = useWide();
  return <View style={[{ flex: 1, width: '100%' }, wide && { maxWidth: COLUMN, alignSelf: 'center' }]}>{children}</View>;
}

const useStyles = makeStyles((colors) => ({
  side: { width: 264, paddingHorizontal: 12, paddingTop: 18, paddingBottom: 12, borderRightWidth: 1, borderRightColor: colors.border, backgroundColor: colors.sidebar },
  top: { paddingHorizontal: 8, paddingBottom: 18 },
  newChat: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 40, borderRadius: radius.sm, backgroundColor: colors.accent },
  newChatText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  nav: { marginTop: 16, gap: 2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, paddingVertical: 8, borderRadius: radius.sm },
  itemOn: { backgroundColor: colors.surface, ...(colors.scheme === 'light' ? { boxShadow: '0 1px 3px rgba(20,21,24,0.06)' } : null) },
  itemHover: { backgroundColor: colors.hover },
  itemText: { fontFamily: fonts.medium, fontSize: 14, color: colors.textSecondary },
  itemTextOn: { color: colors.text },
  heading: { marginTop: 22, marginBottom: 6, paddingHorizontal: 10, fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 0.88, textTransform: 'uppercase', color: colors.textMuted },
  recent: { flex: 1 },
  chatText: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.textSecondary },
  empty: { paddingHorizontal: 10, fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
  device: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: radius.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  deviceName: { fontFamily: fonts.semibold, fontSize: 13, color: colors.text },
  deviceStatus: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted, marginTop: 1 },
}));
