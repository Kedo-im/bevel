import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

/**
 * Behaviour for KeyboardAvoidingView on both platforms. Expo apps are edge-to-edge on
 * Android, so the window no longer resizes for the keyboard: without a behavior the
 * keyboard covers the input.
 */
export const keyboardBehavior = 'padding' as const;

/** Hides the keyboard when the user scrolls. */
export const dismissOnScroll = Platform.OS === 'ios' ? ('interactive' as const) : ('on-drag' as const);

/** True while the on-screen keyboard is showing. */
export function useKeyboardVisible(onShow?: () => void): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    // iOS has "will" events, so the layout changes with the keyboard animation.
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => {
      setVisible(true);
      onShow?.();
    });
    const hide = Keyboard.addListener(hideEvent, () => setVisible(false));
    return () => {
      show.remove();
      hide.remove();
    };
    // Subscribe once; onShow is read when the event fires.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return visible;
}
