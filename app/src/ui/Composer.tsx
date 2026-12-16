import { useEffect, useRef } from 'react';
import { Platform, Pressable, Text, TextInput, View, type TextInputInstance } from 'react-native';
import { SendIcon, StopIcon } from './Icons';
import { fonts, makeStyles, radius, useColors } from './theme';

/** "Ask your Bevel…" field with a send button that turns into stop while answering. */
export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  busy = false,
  disabled = false,
  label,
  autoFocus = false,
  focusOn = 0,
  placeholder = 'Ask your Bevel…',
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  onStop?: () => void;
  busy?: boolean;
  disabled?: boolean;
  label?: string;
  autoFocus?: boolean;
  /** Opens the keyboard each time this changes. */
  focusOn?: number;
  placeholder?: string;
}) {
  const colors = useColors();
  const styles = useStyles();
  const input = useRef<TextInputInstance>(null);
  useEffect(() => {
    if (focusOn) input.current?.focus();
  }, [focusOn]);
  const canSend = !disabled && value.trim().length > 0;
  return (
    <View style={styles.wrap}>
      {label ? (
        <Text style={styles.label} nativeID="ask-label">
          {label}
        </Text>
      ) : null}
      <View style={[styles.field, disabled && { opacity: 0.6 }]}>
        <TextInput
          ref={input}
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={colors.textMuted}
          style={styles.input}
          editable={!disabled}
          autoFocus={autoFocus}
          returnKeyType="send"
          onSubmitEditing={() => canSend && onSend()}
          submitBehavior="submit"
          // Grows with the text. In a browser, Enter in a multiline field would add a line instead of sending.
          multiline={Platform.OS !== 'web'}
          maxLength={4000}
          accessibilityLabel={label ?? 'Ask your Bevel'}
          accessibilityLabelledBy={label ? 'ask-label' : undefined}
        />
        {busy && onStop && !value.trim() ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Stop answering" onPress={onStop} style={[styles.send, styles.stop]}>
            <StopIcon color={colors.text} />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            accessibilityState={{ disabled: !canSend }}
            disabled={!canSend}
            onPress={onSend}
            style={[styles.send, !canSend && { opacity: 0.45 }]}
          >
            <SendIcon />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const useStyles = makeStyles((colors) => ({
  wrap: { gap: 10 },
  label: { fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 60,
    paddingLeft: 18,
    paddingRight: 8,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.lg,
  },
  input: { flex: 1, minHeight: 44, color: colors.text, fontFamily: fonts.regular, fontSize: 16, paddingVertical: 10, maxHeight: 140, textAlignVertical: 'center' },
  send: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center' },
  stop: { backgroundColor: colors.surfaceRaised, borderWidth: 1, borderColor: colors.borderStrong },
}));
