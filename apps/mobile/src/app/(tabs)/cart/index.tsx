import { Link, Stack, router } from 'expo-router';
import { useEffect } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { ProductImage } from '@/components/ProductCard';
import { Button, Card, EmptyState, QuantityStepper, tap } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { useCart } from '@/lib/cart';
import { money, withTax } from '@/lib/format';
import { useProducts, useShop } from '@/lib/queries';
import { colors, font, radius, space } from '@/lib/theme';

export default function Cart() {
  const { lines, count, subtotal, setQuantity, remove, refresh } = useCart();
  const { account } = useAuth();
  const products = useProducts();
  const shop = useShop();

  // Keep cart prices and names in step with the catalogue.
  useEffect(() => {
    if (products.data) refresh(products.data);
  }, [products.data, refresh]);

  const unavailable = products.data ? lines.filter((l) => !products.data!.some((p) => p.sku === l.sku)) : [];
  const { tax, total } = withTax(subtotal, shop.data?.taxRate);
  const currency = lines[0]?.currency ?? 'GHS';

  const checkout = () => {
    if (!account) router.push({ pathname: '/sign-in', params: { next: '/checkout' } });
    else router.push('/checkout');
  };

  return (
    <>
      <Stack.Screen options={{ title: count ? `Cart (${count})` : 'Cart' }} />
      {lines.length === 0 ? (
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ flexGrow: 1 }}>
          <EmptyState icon="cart" title="Your cart is empty" body="Browse the shop and add the equipment you need. Your cart is kept on this phone." action={<Button title="Start shopping" onPress={() => router.navigate('/shop')} />} />
        </ScrollView>
      ) : (
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: space.lg, gap: space.md, paddingBottom: space.xxxl }}>
            {lines.map((l) => {
              const gone = unavailable.includes(l);
              return (
                <Card key={l.sku} style={{ flexDirection: 'row', gap: space.md, padding: space.md }} padded={false}>
                  <Link href={{ pathname: '/product/[sku]', params: { sku: l.sku } }} asChild>
                    <Pressable accessibilityLabel={`Open ${l.name}`}>
                      <ProductImage uri={l.image} size={84} />
                    </Pressable>
                  </Link>
                  <View style={{ flex: 1, gap: 4 }}>
                    <View style={{ flexDirection: 'row', gap: space.sm }}>
                      <Text style={[font.body, { fontWeight: '600', flex: 1 }]} numberOfLines={2}>
                        {l.name}
                      </Text>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${l.name}`}
                        hitSlop={10}
                        onPress={() => {
                          tap();
                          remove(l.sku);
                        }}>
                        <Icon name="close" size={16} color={colors.inkSubtle} />
                      </Pressable>
                    </View>
                    {gone ? (
                      <Text style={{ color: colors.danger, fontSize: 13 }}>No longer in the shop. Remove it to continue.</Text>
                    ) : (
                      <Text style={font.small}>
                        {money(l.price, l.currency)} / {l.unit}
                      </Text>
                    )}
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 'auto' }}>
                      <QuantityStepper compact min={0} value={l.quantity} onChange={(n) => setQuantity(l.sku, n)} />
                      <Text style={font.price}>{money(Number(l.price) * l.quantity, l.currency)}</Text>
                    </View>
                  </View>
                </Card>
              );
            })}
            <View style={styles.note}>
              <Icon name="info" size={16} color={colors.brand} />
              <Text style={[font.small, { flex: 1 }]}>
                Our team confirms prices and availability before you pay. You'll get a proforma invoice in the Orders tab.
              </Text>
            </View>

          <Card style={{ gap: 6 }}>
            <View style={styles.sumRow}>
              <Text style={font.small}>Subtotal</Text>
              <Text style={[font.body, { fontVariant: ['tabular-nums'] }]}>{money(subtotal, currency)}</Text>
            </View>
            <View style={styles.sumRow}>
              <Text style={font.small}>Levies and VAT{shop.data ? ` (${Number(shop.data.taxRate)}%)` : ''}</Text>
              <Text style={[font.body, { fontVariant: ['tabular-nums'] }]}>{money(tax, currency)}</Text>
            </View>
            <View style={[styles.sumRow, { marginTop: 4 }]}>
              <Text style={font.h3}>Estimated total</Text>
              <Text style={[font.h2, { fontVariant: ['tabular-nums'] }]}>{money(total, currency)}</Text>
            </View>
            <Button title={account ? 'Checkout' : 'Sign in to checkout'} icon={account ? 'lock' : 'person'} onPress={checkout} disabled={unavailable.length > 0} style={{ marginTop: space.md }} />
          </Card>
        </ScrollView>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  note: { flexDirection: 'row', gap: space.sm, padding: space.md, borderRadius: radius.md, backgroundColor: colors.brandSoft, alignItems: 'flex-start' },
  sumRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
