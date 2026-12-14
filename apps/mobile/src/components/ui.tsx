import * as Haptics from 'expo-haptics';
import type { ComponentPropsWithRef, ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View, type ViewStyle } from 'react-native';
import type { AppOrderStage } from '@tsm/shared';
import { STAGE_LABELS } from '@/lib/format';
import { colors, font, radius, shadow, space } from '@/lib/theme';
import { Icon, type IconName } from './Icon';

export const tap = () => void Haptics.selectionAsync().catch(() => undefined);

export function Button({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading,
  disabled,
  style,
}: {
  title: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: ViewStyle;
}) {
  const v = VARIANTS[variant];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy: loading }}
      disabled={off}
      onPress={() => {
        tap();
        onPress();
      }}
      style={({ pressed }) => [styles.button, { backgroundColor: v.bg, borderColor: v.border }, pressed && { opacity: 0.85, transform: [{ scale: 0.99 }] }, off && { opacity: 0.5 }, style]}>
      {loading ? (
        <ActivityIndicator color={v.fg} />
      ) : (
        <>
          {icon && <Icon name={icon} size={18} color={v.fg} weight="semibold" />}
          <Text style={[styles.buttonText, { color: v.fg }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

const VARIANTS = {
  primary: { bg: colors.brand, fg: colors.white, border: colors.brand },
  secondary: { bg: colors.surface, fg: colors.brand, border: colors.brandTint },
  ghost: { bg: 'transparent', fg: colors.brand, border: 'transparent' },
  danger: { bg: colors.surface, fg: colors.danger, border: colors.dangerSoft },
};

export function Card({ children, style, padded = true }: { children: ReactNode; style?: ViewStyle; padded?: boolean }) {
  return <View style={[styles.card, padded && { padding: space.lg }, style]}>{children}</View>;
}

export function Chip({ label, active, onPress }: { label: string; active?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={() => {
        tap();
        onPress();
      }}
      style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && { color: colors.white }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

export function QuantityStepper({ value, onChange, min = 1, compact }: { value: number; onChange: (n: number) => void; min?: number; compact?: boolean }) {
  const size = compact ? 30 : 40;
  return (
    <View style={[styles.stepper, { height: size }]}>
      <Pressable
        accessibilityLabel="Decrease quantity"
        hitSlop={8}
        onPress={() => {
          tap();
          onChange(value - 1);
        }}
        disabled={value <= min && min > 0}
        style={[styles.stepBtn, { width: size, height: size }]}>
        <Icon name={value <= 1 && min === 0 ? 'trash' : 'minus'} size={compact ? 14 : 16} color={colors.ink} />
      </Pressable>
      <Text style={[font.h3, { minWidth: 28, textAlign: 'center', fontVariant: ['tabular-nums'] }]} accessibilityLabel={`Quantity ${value}`}>
        {value}
      </Text>
      <Pressable
        accessibilityLabel="Increase quantity"
        hitSlop={8}
        onPress={() => {
          tap();
          onChange(value + 1);
        }}
        style={[styles.stepBtn, { width: size, height: size }]}>
        <Icon name="plus" size={compact ? 14 : 16} color={colors.ink} />
      </Pressable>
    </View>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: IconName; title: string; body: string; action?: ReactNode }) {
  return (
    <View style={styles.empty}>
      <View style={styles.emptyIcon}>
        <Icon name={icon} size={34} color={colors.brand} />
      </View>
      <Text style={[font.h2, { textAlign: 'center' }]}>{title}</Text>
      <Text style={[font.small, { textAlign: 'center', maxWidth: 300 }]}>{body}</Text>
      {action && <View style={{ marginTop: space.md, alignSelf: 'stretch' }}>{action}</View>}
    </View>
  );
}

export function Loading() {
  return (
    <View style={styles.empty}>
      <ActivityIndicator color={colors.brand} />
    </View>
  );
}

const STAGE_TONES: Record<AppOrderStage, { bg: string; fg: string }> = {
  received: { bg: colors.brandSoft, fg: colors.brand },
  confirmed: { bg: colors.warningSoft, fg: colors.warning },
  processing: { bg: colors.brandSoft, fg: colors.brand },
  paid: { bg: colors.successSoft, fg: colors.success },
  delivered: { bg: colors.successSoft, fg: colors.success },
  cancelled: { bg: colors.dangerSoft, fg: colors.danger },
};

export function StagePill({ stage }: { stage: AppOrderStage }) {
  const t = STAGE_TONES[stage];
  return (
    <View style={[styles.pill, { backgroundColor: t.bg }]}>
      <View style={[styles.dot, { backgroundColor: t.fg }]} />
      <Text style={{ color: t.fg, fontSize: 12, fontWeight: '600' }}>{STAGE_LABELS[stage]}</Text>
    </View>
  );
}

export function Field({ label, error, hint, ...props }: ComponentPropsWithRef<typeof TextInput> & { label: string; error?: string; hint?: string }) {
  return (
    <View style={{ gap: 6 }}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        placeholderTextColor={colors.inkSubtle}
        accessibilityLabel={label}
        {...props}
        style={[styles.input, props.multiline && { minHeight: 88, textAlignVertical: 'top', paddingTop: 12 }, error && { borderColor: colors.danger }, props.style]}
      />
      {error ? <Text style={{ color: colors.danger, fontSize: 13 }}>{error}</Text> : hint ? <Text style={font.small}>{hint}</Text> : null}
    </View>
  );
}

export function Row({ icon, label, detail, onPress, danger }: { icon: IconName; label: string; detail?: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surfaceMuted }]}>
      <View style={[styles.rowIcon, danger && { backgroundColor: colors.dangerSoft }]}>
        <Icon name={icon} size={18} color={danger ? colors.danger : colors.brand} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[font.body, danger && { color: colors.danger }]}>{label}</Text>
        {detail && <Text style={font.small}>{detail}</Text>}
      </View>
      {!danger && <Icon name="chevronRight" size={14} color={colors.inkSubtle} />}
    </Pressable>
  );
}

export function SectionTitle({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.sectionTitle}>
      <Text style={font.h2}>{title}</Text>
      {action && (
        <Pressable accessibilityRole="button" hitSlop={10} onPress={onAction}>
          <Text style={{ color: colors.brand, fontWeight: '600', fontSize: 14 }}>{action}</Text>
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 52, borderRadius: radius.md, borderWidth: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingHorizontal: space.xl },
  buttonText: { fontSize: 16, fontWeight: '600' },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, ...shadow },
  chip: { paddingHorizontal: 16, height: 38, borderRadius: radius.pill, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.line, justifyContent: 'center' },
  chipActive: { backgroundColor: colors.brand, borderColor: colors.brand },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  stepper: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surfaceMuted, borderRadius: radius.pill },
  stepBtn: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xxl, gap: space.sm, minHeight: 320 },
  emptyIcon: { width: 76, height: 76, borderRadius: 38, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, alignSelf: 'flex-start' },
  dot: { width: 6, height: 6, borderRadius: 3 },
  label: { fontSize: 13, fontWeight: '600', color: colors.inkMuted },
  input: { minHeight: 50, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, paddingHorizontal: 14, fontSize: 16, color: colors.ink },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: 12, paddingHorizontal: space.lg },
  rowIcon: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.md },
});
