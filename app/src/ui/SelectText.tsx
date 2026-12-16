import { Modal, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CloseIcon } from './Icons';
import { IconButton } from './kit';
import { fonts, makeStyles, useColors } from './theme';

/** An answer on its own page, where a long-press selects any part of it. */
export function SelectText({ text, onClose }: { text: string | null; onClose: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={text !== null} animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={[styles.page, { paddingTop: insets.top + 8 }]}>
        <View style={styles.head}>
          <IconButton label="Close" onPress={onClose}>
            <CloseIcon />
          </IconButton>
          <Text style={styles.title} accessibilityRole="header">
            Select text
          </Text>
          <View style={{ width: 44 }} />
        </View>
        {/* iOS selects part of a text only in a field; Android only in a text. */}
        {Platform.OS === 'ios' ? (
          <TextInput value={text ?? ''} editable={false} multiline style={[styles.text, styles.field]} />
        ) : (
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 20 }}>
            <Text selectable selectionColor={colors.accent} style={styles.text}>
              {text}
            </Text>
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const useStyles = makeStyles((colors) => ({
  page: { flex: 1, backgroundColor: colors.bg },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: colors.border },
  title: { flex: 1, textAlign: 'center', fontFamily: fonts.semibold, fontSize: 16, color: colors.text },
  text: { fontFamily: fonts.regular, fontSize: 16, lineHeight: 24, color: colors.text },
  field: { flex: 1, padding: 20, textAlignVertical: 'top' },
}));
