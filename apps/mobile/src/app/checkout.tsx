import { useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { Redirect, router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { AppOrderSummaryDto, AppPaymentMethod, WebsiteDeliveryMethod } from '@tsm/shared';
import { Icon, type IconName } from '@/components/Icon';
import { ProductImage } from '@/components/ProductCard';
import { Button, Card, Field, tap } from '@/components/ui';
import { ApiError, api, errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCart } from '@/lib/cart';
import { PAYMENT_METHODS, money, withTax } from '@/lib/format';
import { useShop } from '@/lib/queries';
import { colors, font, radius, space } from '@/lib/theme';

export default function Checkout() {
  const { account } = useAuth();
  const { lines, subtotal, clear } = useCart();
  const shop = useShop();
  const queryClient = useQueryClient();
  const [delivery, setDelivery] = useState<WebsiteDeliveryMethod>('delivery');
  const [address, setAddress] = useState(account?.address ?? '');
  const [payment, setPayment] = useState<AppPaymentMethod>('momo');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  // One key per checkout, so a retry after a dropped connection can't place the order twice.
  const [submissionKey] = useState(() => Crypto.randomUUID().replace(/-/g, ''));

  if (!account) return <Redirect href={{ pathname: '/sign-in', params: { next: '/checkout' } }} />;
  if (!lines.length) return <Redirect href="/cart" />;

  const currency = lines[0]?.currency ?? 'GHS';
  const { tax, total } = withTax(subtotal, shop.data?.taxRate);

  const place = async () => {
    setErrors({});
    if (!account.complete) {
      router.push('/profile');
      return;
    }
    if (delivery === 'delivery' && !address.trim()) {
      setErrors({ address: 'Enter the delivery address, with a landmark or GPS code.' });
      return;
    }
    setBusy(true);
    try {
      const order = await api<AppOrderSummaryDto>('/orders', {
        method: 'POST',
        body: {
          submissionKey,
          items: lines.map((l) => ({ sku: l.sku, quantity: l.quantity })),
          delivery,
          address: delivery === 'delivery' ? address.trim() : undefined,
          paymentMethod: payment,
          reference: reference.trim() || undefined,
          notes: notes.trim() || undefined,
        },
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      clear();
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      router.dismissAll();
      router.push({ pathname: '/order-placed', params: { id: order.id, reference: order.reference } });
    } catch (e) {
      if (e instanceof ApiError && Object.keys(e.fields).length) setErrors(e.fields);
      setErrors((prev) => ({ ...prev, form: errorText(e) }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: space.xxxl }}>
        <Section title="Contact">
          <Pressable onPress={() => router.push('/profile')} style={styles.contact} accessibilityRole="button" accessibilityLabel="Edit your details">
            <View style={{ flex: 1 }}>
              <Text style={[font.body, { fontWeight: '600' }]}>{account.fullName ?? 'Add your name'}</Text>
              <Text style={font.small}>{[account.organisation, account.phone ?? 'Add a phone number', account.email].filter(Boolean).join(' · ')}</Text>
            </View>
            <Icon name="pencil" size={16} color={colors.brand} />
          </Pressable>
          {!account.complete && <Text style={{ color: colors.warning, fontSize: 13 }}>Add your name and phone number before ordering.</Text>}
        </Section>

        <Section title="Delivery">
          <View style={{ flexDirection: 'row', gap: space.md }}>
            <Choice icon="truck" title="Deliver" body="Across Ghana" active={delivery === 'delivery'} onPress={() => setDelivery('delivery')} />
            <Choice icon="store" title="Pick up" body="From our Accra office" active={delivery === 'pickup'} onPress={() => setDelivery('pickup')} />
          </View>
          {delivery === 'delivery' ? (
            <Field label="Delivery address" value={address} onChangeText={setAddress} placeholder="Facility, street, town, landmark or GPS code" multiline error={errors.address} autoComplete="street-address" textContentType="fullStreetAddress" />
          ) : (
            shop.data?.address && <Text style={font.small}>Pick up from {shop.data.address}. We’ll tell you when it’s ready.</Text>
          )}
        </Section>

        <Section title="How you'll pay">
          <Text style={font.small}>Nothing is charged now. You pay once we confirm the order and send the proforma invoice.</Text>
          <View style={{ gap: space.sm }}>
            {PAYMENT_METHODS.map((m) => (
              <Pressable
                key={m.value}
                accessibilityRole="radio"
                accessibilityState={{ checked: payment === m.value }}
                onPress={() => {
                  tap();
                  setPayment(m.value);
                }}
                style={[styles.option, payment === m.value && styles.optionActive]}>
                <View style={[styles.radio, payment === m.value && styles.radioActive]}>{payment === m.value && <View style={styles.radioDot} />}</View>
                <View style={{ flex: 1 }}>
                  <Text style={[font.body, { fontWeight: '600' }]}>{m.label}</Text>
                  <Text style={font.small}>{m.hint}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        </Section>

        <Section title="Extra details (optional)">
          <Field label="Your PO, LPO or tender reference" value={reference} onChangeText={setReference} placeholder="e.g. LPO-2026-118" maxLength={80} error={errors.reference} />
          <Field label="Notes for our team" value={notes} onChangeText={setNotes} placeholder="Installation, preferred delivery time, specifications…" multiline maxLength={2000} error={errors.notes} />
        </Section>

        <Section title={`Order summary · ${lines.length} item${lines.length === 1 ? '' : 's'}`}>
          {lines.map((l) => (
            <View key={l.sku} style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
              <ProductImage uri={l.image} size={44} rounded={radius.sm} />
              <Text style={[font.body, { flex: 1 }]} numberOfLines={1}>
                {l.quantity} × {l.name}
              </Text>
              <Text style={font.body}>{money(Number(l.price) * l.quantity, l.currency)}</Text>
            </View>
          ))}
          <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.line }} />
          <Sum label="Subtotal" value={money(subtotal, currency)} />
          <Sum label="Levies and VAT" value={money(tax, currency)} />
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text style={font.h3}>Estimated total</Text>
            <Text style={font.h2}>{money(total, currency)}</Text>
          </View>
        </Section>

        {errors.form && (
          <View style={styles.error}>
            <Icon name="info" size={16} color={colors.danger} />
            <Text style={{ color: colors.danger, flex: 1 }}>{errors.form}</Text>
          </View>
        )}
        <Button title={account.complete ? 'Place order' : 'Add your details to continue'} icon="check" loading={busy} onPress={() => void place()} />
        <Text style={[font.small, { textAlign: 'center' }]}>Our team will confirm prices, stock and delivery, then send your proforma invoice.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card style={{ gap: space.md }}>
      <Text style={font.h3}>{title}</Text>
      {children}
    </Card>
  );
}

function Choice({ icon, title, body, active, onPress }: { icon: IconName; title: string; body: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: active }}
      onPress={() => {
        tap();
        onPress();
      }}
      style={[styles.choice, active && styles.optionActive]}>
      <Icon name={icon} size={22} color={active ? colors.brand : colors.inkMuted} />
      <Text style={[font.body, { fontWeight: '600' }]}>{title}</Text>
      <Text style={font.small}>{body}</Text>
    </Pressable>
  );
}

function Sum({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <Text style={font.small}>{label}</Text>
      <Text style={font.body}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  contact: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, backgroundColor: colors.canvas },
  choice: { flex: 1, padding: space.md, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line, gap: 4 },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line },
  optionActive: { borderColor: colors.brand, backgroundColor: colors.brandSoft },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.inkSubtle, alignItems: 'center', justifyContent: 'center' },
  radioActive: { borderColor: colors.brand },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.brand },
  error: { flexDirection: 'row', gap: space.sm, alignItems: 'center', padding: space.md, borderRadius: radius.md, backgroundColor: colors.dangerSoft },
});
