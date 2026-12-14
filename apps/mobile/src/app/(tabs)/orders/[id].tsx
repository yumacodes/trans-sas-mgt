import { File, Paths } from 'expo-file-system';
import { Stack, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Alert, Linking, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { PAYMENT_METHODS, money, dateTime, shortDate } from '@/lib/format';
import { Icon } from '@/components/Icon';
import { ProductImage } from '@/components/ProductCard';
import { Button, Card, EmptyState, Loading, StagePill } from '@/components/ui';
import { API_URL, currentToken, errorText } from '@/lib/api';
import { useOrder, useShop } from '@/lib/queries';
import { colors, font, radius, space } from '@/lib/theme';

export default function OrderDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const order = useOrder(id);
  const shop = useShop();
  const [downloading, setDownloading] = useState(false);
  const o = order.data;

  const openDocument = async () => {
    if (!o) return;
    setDownloading(true);
    try {
      const res = await fetch(`${API_URL}/orders/${o.id}/document`, { headers: { Authorization: `Bearer ${currentToken() ?? ''}` } });
      if (!res.ok) throw new Error('The proforma invoice isn’t ready yet. Try again later.');
      const file = new File(Paths.cache, `${o.reference.replace(/[^\w.-]/g, '_')}.pdf`);
      if (file.exists) file.delete();
      file.create();
      file.write(new Uint8Array(await res.arrayBuffer()));
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: `Proforma ${o.reference}` });
    } catch (e) {
      Alert.alert('Couldn’t open the invoice', errorText(e));
    } finally {
      setDownloading(false);
    }
  };

  const contact = (kind: 'call' | 'whatsapp') => {
    const info = shop.data;
    if (!info) return;
    const digits = (kind === 'whatsapp' ? info.whatsapp ?? info.phone : info.phone)?.replace(/[^\d+]/g, '');
    if (!digits) return;
    const text = encodeURIComponent(`Hello, I'm asking about my order ${o?.reference ?? ''}.`);
    void Linking.openURL(kind === 'call' ? `tel:${digits}` : `https://wa.me/${digits.replace(/^\+/, '')}?text=${text}`);
  };

  return (
    <>
      <Stack.Screen options={{ title: o?.reference ?? 'Order', headerLargeTitleEnabled: false }} />
      {order.isLoading ? (
        <Loading />
      ) : !o ? (
        <EmptyState icon="info" title="Couldn't load this order" body={errorText(order.error)} action={<Button title="Try again" onPress={() => void order.refetch()} />} />
      ) : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: space.xxxl }}
          refreshControl={<RefreshControl refreshing={order.isRefetching} onRefresh={() => void order.refetch()} tintColor={colors.brand} />}>
          <Card style={{ gap: space.sm }}>
            <View style={styles.between}>
              <Text style={font.small}>Placed {dateTime(o.placedAt)}</Text>
              <StagePill stage={o.stage} />
            </View>
            <Text style={[font.body, { marginTop: 4 }]}>{o.nextStep}</Text>
          </Card>

          <Card>
            <Text style={[font.h3, { marginBottom: space.md }]}>Progress</Text>
            {o.timeline.map((t, i) => {
              const last = i === o.timeline.length - 1;
              return (
                <View key={t.stage} style={{ flexDirection: 'row', gap: space.md }}>
                  <View style={{ alignItems: 'center' }}>
                    <View style={[styles.node, t.done ? { backgroundColor: o.stage === 'cancelled' && last ? colors.danger : colors.brand } : styles.nodeIdle]}>
                      {t.done && <Icon name="check" size={12} color={colors.white} weight="bold" />}
                    </View>
                    {!last && <View style={[styles.rail, t.done && o.timeline[i + 1]?.done && { backgroundColor: colors.brand }]} />}
                  </View>
                  <View style={{ flex: 1, paddingBottom: last ? 0 : space.lg }}>
                    <Text style={[font.body, { fontWeight: '600', color: t.done ? colors.ink : colors.inkSubtle }]}>{t.label}</Text>
                    {t.at && <Text style={font.small}>{shortDate(t.at)}</Text>}
                  </View>
                </View>
              );
            })}
          </Card>

          <Card style={{ gap: space.md }}>
            <Text style={font.h3}>Items</Text>
            {o.items.map((it, i) => (
              <View key={`${it.sku ?? it.name}-${i}`} style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
                <ProductImage uri={it.image} size={52} rounded={radius.sm} />
                <View style={{ flex: 1 }}>
                  <Text style={[font.body, { fontWeight: '500' }]} numberOfLines={2}>
                    {it.name}
                  </Text>
                  <Text style={font.small}>
                    {Number(it.quantity)} {it.unit} × {money(it.unitPrice, o.currency)}
                  </Text>
                </View>
                <Text style={font.price}>{money(it.amount, o.currency)}</Text>
              </View>
            ))}
            <View style={styles.divider} />
            <View style={styles.between}>
              <Text style={font.small}>Subtotal</Text>
              <Text style={font.body}>{money(o.subtotal, o.currency)}</Text>
            </View>
            <View style={styles.between}>
              <Text style={font.small}>Levies and VAT</Text>
              <Text style={font.body}>{money(o.tax, o.currency)}</Text>
            </View>
            <View style={styles.between}>
              <Text style={font.h3}>{o.totalIsFinal ? 'Total' : 'Estimated total'}</Text>
              <Text style={font.h2}>{money(o.total, o.currency)}</Text>
            </View>
            {Number(o.paid) > 0 && (
              <View style={styles.between}>
                <Text style={[font.small, { color: colors.success }]}>Paid</Text>
                <Text style={[font.body, { color: colors.success }]}>{money(o.paid, o.currency)}</Text>
              </View>
            )}
            {!o.totalIsFinal && <Text style={font.small}>Our team confirms prices and availability before you pay.</Text>}
          </Card>

          <Card style={{ gap: space.md }}>
            <Detail icon={o.delivery === 'delivery' ? 'truck' : 'store'} label={o.delivery === 'delivery' ? 'Delivery' : 'Pickup in Accra'} value={o.delivery === 'delivery' ? o.address : shop.data?.address ?? null} />
            <Detail icon="card" label="Payment" value={PAYMENT_METHODS.find((p) => p.value === o.paymentMethod)?.label ?? 'To be agreed'} />
            {o.customerReference && <Detail icon="doc" label="Your reference" value={o.customerReference} />}
            {o.notes && <Detail icon="pencil" label="Notes" value={o.notes} />}
          </Card>

          {o.hasDocument && <Button title="Proforma invoice (PDF)" icon="doc" variant="secondary" loading={downloading} onPress={() => void openDocument()} />}

          {shop.data && (shop.data.phone || shop.data.whatsapp) && (
            <View style={{ flexDirection: 'row', gap: space.md }}>
              {shop.data.phone && <Button title="Call us" icon="phone" variant="secondary" onPress={() => contact('call')} style={{ flex: 1 }} />}
              {(shop.data.whatsapp || shop.data.phone) && <Button title="WhatsApp" icon="whatsapp" variant="secondary" onPress={() => contact('whatsapp')} style={{ flex: 1 }} />}
            </View>
          )}
        </ScrollView>
      )}
    </>
  );
}

function Detail({ icon, label, value }: { icon: Parameters<typeof Icon>[0]['name']; label: string; value: string | null }) {
  return (
    <View style={{ flexDirection: 'row', gap: space.md }}>
      <View style={styles.detailIcon}>
        <Icon name={icon} size={16} color={colors.brand} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[font.body, { fontWeight: '600' }]}>{label}</Text>
        {value && <Text style={font.small}>{value}</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  node: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  nodeIdle: { borderWidth: 2, borderColor: colors.line, backgroundColor: colors.surface },
  rail: { width: 2, flex: 1, backgroundColor: colors.line, marginVertical: 2 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.line },
  detailIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' },
});
