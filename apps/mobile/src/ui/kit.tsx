import type { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputProps,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { startAligned } from '../platform/direction';
import { useWords } from '../state/language';
import { radius, space, usePalette } from './theme';
import { font, type TextKind, textStyles } from './type';

/** The few parts every screen is made of. No cards: ground, hairlines and ink. */

export function Words({
  children,
  kind = 'body',
  tone = 'text',
}: {
  readonly children: ReactNode;
  readonly kind?: TextKind;
  readonly tone?: 'text' | 'textMuted' | 'textFaint' | 'nowText' | 'critical' | 'onAccent';
}) {
  const palette = usePalette();
  const { language } = useWords();
  return (
    <Text
      style={[
        textStyles[kind],
        font(language, kind),
        startAligned(language),
        { color: palette[tone] },
      ]}
    >
      {children}
    </Text>
  );
}

export function Screen({ children }: { readonly children: ReactNode }) {
  const palette = usePalette();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ backgroundColor: palette.canvas }}
      contentContainerStyle={[styles.screen, { paddingBottom: insets.bottom + space.xl }]}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Words kind="label" tone="textFaint">
        {title}
      </Words>
      <View>{children}</View>
    </View>
  );
}

/** One line of a list. The yellow mark says "waits for you"; it never stands without words. */
export function Row({
  title,
  note,
  mark,
  trailing,
  onPress,
}: {
  readonly title: string;
  readonly note?: string | undefined;
  readonly mark?: 'now' | 'critical' | undefined;
  readonly trailing?: string | undefined;
  readonly onPress?: (() => void) | undefined;
}) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole={onPress === undefined ? 'text' : 'button'}
      disabled={onPress === undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { borderBottomColor: palette.divider, opacity: pressed ? 0.6 : 1 },
      ]}
    >
      <View
        style={[
          styles.mark,
          { backgroundColor: mark === undefined ? 'transparent' : palette[mark] },
        ]}
      />
      <View style={styles.rowText}>
        <Words kind="strong">{title}</Words>
        {note === undefined ? null : (
          <Words kind="note" tone="textMuted">
            {note}
          </Words>
        )}
      </View>
      {trailing === undefined ? null : (
        <Words kind="note" tone={mark === 'critical' ? 'critical' : 'textFaint'}>
          {trailing}
        </Words>
      )}
    </Pressable>
  );
}

export function Button({
  label,
  onPress,
  quiet = false,
  disabled = false,
}: {
  readonly label: string;
  readonly onPress: () => void;
  readonly quiet?: boolean;
  readonly disabled?: boolean;
}) {
  const palette = usePalette();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: quiet ? 'transparent' : palette.accent,
          borderColor: quiet ? palette.border : palette.accent,
          opacity: disabled ? 0.4 : pressed ? 0.8 : 1,
        },
      ]}
    >
      <Words kind="strong" tone={quiet ? 'text' : 'onAccent'}>
        {label}
      </Words>
    </Pressable>
  );
}

export function Field({ label, ...input }: TextInputProps & { readonly label: string }) {
  const palette = usePalette();
  const { language } = useWords();
  return (
    <View style={styles.field}>
      <Words kind="label" tone="textFaint">
        {label}
      </Words>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={palette.textFaint}
        {...input}
        style={[
          styles.input,
          font(language, 'body'),
          startAligned(language),
          {
            color: palette.text,
            borderColor: palette.border,
            backgroundColor: palette.raised,
          },
          input.multiline === true ? styles.tall : null,
        ]}
      />
    </View>
  );
}

/** A choice among a few, as buttons that say which is on. */
export function Choice<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  readonly label: string;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly value: T | null;
  readonly onChange: (value: T) => void;
}) {
  const palette = usePalette();
  return (
    <View style={styles.field}>
      <Words kind="label" tone="textFaint">
        {label}
      </Words>
      <View style={styles.options}>
        {options.map((option) => {
          const on = option.value === value;
          return (
            <Pressable
              key={option.value}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              onPress={() => {
                onChange(option.value);
              }}
              style={[
                styles.option,
                {
                  borderColor: on ? palette.accent : palette.divider,
                  backgroundColor: on ? palette.accent : 'transparent',
                },
              ]}
            >
              <Words kind="note" tone={on ? 'onAccent' : 'text'}>
                {option.label}
              </Words>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function Notice({
  children,
  tone = 'now',
}: {
  readonly children: ReactNode;
  readonly tone?: 'now' | 'critical';
}) {
  const palette = usePalette();
  return (
    <View
      accessibilityRole="alert"
      style={[
        styles.notice,
        { backgroundColor: tone === 'now' ? palette.nowSoft : palette.criticalTint },
      ]}
    >
      <Words kind="note" tone={tone === 'now' ? 'nowText' : 'critical'}>
        {children}
      </Words>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    paddingHorizontal: space.m,
    paddingTop: space.m,
    gap: space.l,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
  },
  section: { gap: space.s },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.s,
    paddingVertical: space.m - space.xs,
    minHeight: 56,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  // In the margin, so that a marked row's words still line up with everything else.
  mark: {
    position: 'absolute',
    start: -space.s - 2,
    top: space.s,
    bottom: space.s,
    width: 3,
    borderRadius: 2,
  },
  rowText: { flex: 1, gap: 2 },
  button: {
    minHeight: 48,
    borderRadius: radius.control,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.m,
  },
  field: { gap: space.xs },
  input: {
    borderWidth: 1,
    borderRadius: radius.control,
    minHeight: 48,
    paddingHorizontal: space.m - space.xs,
    fontSize: 16,
  },
  tall: { minHeight: 96, textAlignVertical: 'top', paddingVertical: space.s },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: space.s },
  option: {
    minHeight: 44,
    justifyContent: 'center',
    borderRadius: radius.control,
    borderWidth: 1,
    paddingHorizontal: space.m - space.xs,
  },
  notice: { borderRadius: radius.panel, padding: space.m - space.xs },
});
