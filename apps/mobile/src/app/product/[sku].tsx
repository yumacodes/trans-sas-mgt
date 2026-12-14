import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { FlatList, Pressable, ScrollView, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/Icon';
import { ProductCard, ProductImage, StockBadge } from '@/components/ProductCard';
import { Button, EmptyState, Loading, QuantityStepper, tap } from '@/components/ui';
import { errorText } from '@/lib/api';
import { useCart } from '@/lib/cart';
import { money } from '@/lib/format';
import { useProduct, useProducts } from '@/lib/queries';
import { colors, font, radius, space } from '@/lib/theme';

export default function ProductDetail() {
  const { sku } = useLocalSearchParams<{ sku: string }>();
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const product = useProduct(sku);
  const all = useProducts();
  const { add, lines, saved, toggleSaved } = useCart();
  const [qty, setQty] = useState(1);
  const [page, setPage] = useState(0);
  const [added, setAdded] = useState(false);
  const p = product.data;

  const related = useMemo(
    () => (p && all.data ? all.data.filter((x) => x.sku !== p.sku && x.category === p.category).slice(0, 8) : []),
    [p, all.data],
  );
  const inCart = lines.find((l) => l.sku === sku)?.quantity ?? 0;
  const imageWidth = Math.min(width, 700);

  if (product.isLoading && !p) return <Loading />;
  if (!p)
    return (
      <>
        <Stack.Screen options={{ headerTransparent: false, title: 'Product' }} />
        <EmptyState icon="info" title="Product not found" body={product.error ? errorText(product.error) : 'It may have been removed from the shop.'} action={<Button title="Back to the shop" onPress={() => router.navigate('/shop')} />} />
      </>
    );

  const images = p.images.length ? p.images : [null];
  const isSaved = saved.includes(p.sku);

  const addToCart = () => {
    add(p, qty);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    setAdded(true);
    setTimeout(() => setAdded(false), 1800);
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Share"
                hitSlop={8}
                onPress={() => void Share.share({ message: `${p.name} – ${money(p.price, p.currency)} at Trans-Sas` })}
                style={styles.headerBtn}>
                <Icon name="share" size={17} color={colors.ink} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={isSaved ? 'Remove from saved' : 'Save for later'}
                hitSlop={8}
                onPress={() => {
                  tap();
                  toggleSaved(p.sku);
                }}
                style={styles.headerBtn}>
                <Icon name={isSaved ? 'heartFill' : 'heart'} size={17} color={isSaved ? colors.danger : colors.ink} />
              </Pressable>
            </View>
          ),
        }}
      />
      <ScrollView contentContainerStyle={{ paddingBottom: 130 + insets.bottom }}>
        <View style={{ backgroundColor: colors.white, paddingTop: insets.top + 44, alignItems: 'center' }}>
          <FlatList
            data={images}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(u, i) => `${u ?? 'none'}-${i}`}
            style={{ width: imageWidth }}
            onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / imageWidth))}
            renderItem={({ item }) => (
              <View style={{ width: imageWidth, height: imageWidth * 0.85, alignItems: 'center', justifyContent: 'center', padding: space.xl }}>
                {item ? (
                  <Image source={{ uri: item }} style={{ width: '100%', height: '100%' }} contentFit="contain" transition={200} accessibilityLabel={p.name} />
                ) : (
                  <ProductImage uri={null} size={imageWidth * 0.5} />
                )}
              </View>
            )}
          />
          {images.length > 1 && (
            <View style={styles.dots}>
              {images.map((_, i) => (
                <View key={i} style={[styles.dot, i === page && styles.dotActive]} />
              ))}
            </View>
          )}
        </View>

        <View style={styles.sheet}>
          <View style={{ gap: 6 }}>
            {(p.brand || p.category) && <Text style={font.tiny}>{[p.brand, p.category].filter(Boolean).join(' · ').toUpperCase()}</Text>}
            <Text style={[font.title, { fontSize: 24 }]}>{p.name}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: 4 }}>
              <Text style={[font.h2, { color: colors.brand }]}>{money(p.price, p.currency)}</Text>
              <Text style={font.small}>per {p.unit} · before VAT</Text>
            </View>
            <StockBadge inStock={p.inStock} />
          </View>

          <View style={styles.facts}>
            <Fact icon="truck" title="Delivery" body="Across Ghana, or pickup in Accra" />
            <Fact icon="shield" title="Warranty" body={p.warrantyMonths ? `${p.warrantyMonths} months` : 'Ask our team'} />
            <Fact icon="card" title="Pay later" body="MoMo, transfer or on delivery" />
          </View>

          {p.description && (
            <View style={{ gap: space.sm }}>
              <Text style={font.h3}>About this item</Text>
              <Text style={[font.body, { color: colors.inkMuted }]}>{p.description}</Text>
            </View>
          )}

          <View style={{ gap: 2 }}>
            <Spec label="Product code" value={p.sku} />
            {p.model && <Spec label="Model" value={p.model} />}
            {p.brand && <Spec label="Brand" value={p.brand} />}
            <Spec label="Sold per" value={p.unit} />
          </View>

          {related.length > 0 && (
            <View style={{ gap: space.md }}>
              <Text style={font.h3}>More in {p.category}</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.md, paddingBottom: space.sm }} style={{ marginHorizontal: -space.lg }}>
                <View style={{ width: space.lg - space.md }} />
                {related.map((r) => (
                  <ProductCard key={r.sku} product={r} width={Math.min(180, width / 2.4)} />
                ))}
                <View style={{ width: space.lg - space.md }} />
              </ScrollView>
            </View>
          )}
        </View>
      </ScrollView>

      <View style={[styles.bar, { paddingBottom: Math.max(insets.bottom, space.lg) }]}>
        <QuantityStepper value={qty} onChange={(n) => setQty(Math.max(1, Math.min(9999, n)))} />
        <Button
          title={added ? 'Added to cart' : inCart ? `Add · ${inCart} in cart` : 'Add to cart'}
          icon={added ? 'checkCircle' : 'cart'}
          onPress={addToCart}
          style={{ flex: 1 }}
        />
      </View>
      {added && (
        <Pressable style={[styles.toast, { bottom: Math.max(insets.bottom, space.lg) + 76 }]} onPress={() => router.navigate('/cart')} accessibilityRole="button">
          <Text style={{ color: colors.white, fontWeight: '600' }}>Added to your cart</Text>
          <Text style={{ color: '#C9CCF5', fontWeight: '600' }}>View cart</Text>
        </Pressable>
      )}
    </View>
  );
}

function Fact({ icon, title, body }: { icon: Parameters<typeof Icon>[0]['name']; title: string; body: string }) {
  return (
    <View style={styles.fact}>
      <Icon name={icon} size={20} color={colors.brand} />
      <Text style={[font.small, { color: colors.ink, fontWeight: '600' }]}>{title}</Text>
      <Text style={[font.small, { fontSize: 12, lineHeight: 16 }]}>{body}</Text>
    </View>
  );
}

function Spec({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.spec}>
      <Text style={font.small}>{label}</Text>
      <Text style={[font.body, { fontWeight: '500', flexShrink: 1, textAlign: 'right' }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headerBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.92)', alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: 6, paddingBottom: space.lg },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.brandTint },
  dotActive: { width: 18, backgroundColor: colors.brand },
  sheet: { marginTop: -space.xl, backgroundColor: colors.surface, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: space.lg, paddingTop: space.xl, gap: space.xl },
  facts: { flexDirection: 'row', gap: space.sm },
  fact: { flex: 1, backgroundColor: colors.canvas, borderRadius: radius.md, padding: space.md, gap: 4 },
  spec: { flexDirection: 'row', justifyContent: 'space-between', gap: space.lg, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: space.md, alignItems: 'center', backgroundColor: colors.surface, paddingHorizontal: space.lg, paddingTop: space.md, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  toast: { position: 'absolute', left: space.lg, right: space.lg, flexDirection: 'row', justifyContent: 'space-between', backgroundColor: colors.ink, borderRadius: radius.md, paddingHorizontal: space.lg, paddingVertical: 14 },
});
