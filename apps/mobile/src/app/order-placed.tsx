import { router, useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/Icon';
import { Button } from '@/components/ui';
import { colors, font, space } from '@/lib/theme';

const STEPS = [
  { title: 'We check your order', body: 'Our sales team confirms prices, stock and delivery, usually within one working day.' },
  { title: 'You get a proforma invoice', body: 'It appears in the Orders tab, with bank and MoMo details.' },
  { title: 'Pay, and we deliver', body: 'Pay the way you chose. We prepare and deliver, or tell you when to pick up.' },
];

export default function OrderPlaced() {
  const { id, reference } = useLocalSearchParams<{ id: string; reference: string }>();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.screen, { paddingTop: insets.top + space.xxxl, paddingBottom: insets.bottom + space.lg }]}>
      <View style={{ alignItems: 'center', gap: space.md }}>
        <View style={styles.badge}>
          <Icon name="check" size={44} color={colors.white} weight="bold" />
        </View>
        <Text style={[font.title, { textAlign: 'center' }]}>Order received</Text>
        <Text style={[font.body, { textAlign: 'center', color: colors.inkMuted }]}>
          Thank you. Your order reference is <Text style={{ fontWeight: '700', color: colors.ink }}>{reference}</Text>.
        </Text>
      </View>

      <View style={{ gap: space.lg, marginTop: space.xxl }}>
        {STEPS.map((s, i) => (
          <View key={s.title} style={{ flexDirection: 'row', gap: space.md }}>
            <View style={styles.num}>
              <Text style={{ color: colors.brand, fontWeight: '700' }}>{i + 1}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={font.h3}>{s.title}</Text>
              <Text style={font.small}>{s.body}</Text>
            </View>
          </View>
        ))}
      </View>

      <View style={{ flex: 1 }} />
      <View style={{ gap: space.sm }}>
        <Button
          title="Track this order"
          onPress={() => {
            router.dismissAll();
            router.navigate('/orders');
            router.push({ pathname: '/orders/[id]', params: { id } });
          }}
        />
        <Button
          title="Continue shopping"
          variant="ghost"
          onPress={() => {
            router.dismissAll();
            router.navigate('/home');
          }}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface, paddingHorizontal: space.xl },
  badge: { width: 88, height: 88, borderRadius: 44, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm },
  num: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
});
