import { Image } from 'expo-image';
import { Link } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { AppProductDto } from '@tsm/shared';
import { useCart } from '@/lib/cart';
import { money } from '@/lib/format';
import { colors, font, radius, shadow, space } from '@/lib/theme';
import { Icon } from './Icon';
import { tap } from './ui';

export function ProductImage({ uri, size, rounded = radius.md }: { uri: string | null | undefined; size?: number; rounded?: number }) {
  return (
    <View style={[styles.imageWrap, { borderRadius: rounded }, size ? { width: size, height: size } : { aspectRatio: 1 }]}>
      {uri ? (
        <Image source={{ uri }} style={[StyleSheet.absoluteFill, { margin: size ? Math.round(size * 0.08) : 10 }]} contentFit="contain" transition={200} cachePolicy="memory-disk" accessibilityIgnoresInvertColors />
      ) : (
        <Icon name="medical" size={size ? size * 0.38 : 40} color={colors.brandTint} />
      )}
    </View>
  );
}

export function StockBadge({ inStock }: { inStock: boolean }) {
  return (
    <View style={styles.stock}>
      <View style={[styles.stockDot, { backgroundColor: inStock ? colors.success : colors.warning }]} />
      <Text style={[font.small, { fontSize: 12, color: inStock ? colors.success : colors.warning }]}>{inStock ? 'In stock' : 'On order'}</Text>
    </View>
  );
}

export function ProductCard({ product, width }: { product: AppProductDto; width?: number }) {
  const { add, saved, toggleSaved } = useCart();
  const isSaved = saved.includes(product.sku);
  return (
    <Link href={{ pathname: '/product/[sku]', params: { sku: product.sku } }} asChild>
      <Pressable style={({ pressed }) => [styles.card, width ? { width } : { flex: 1 }, pressed && { opacity: 0.92 }]} accessibilityLabel={`${product.name}, ${money(product.price, product.currency)}`}>
        <View>
          <ProductImage uri={product.images[0]} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={isSaved ? 'Remove from saved' : 'Save for later'}
            hitSlop={8}
            onPress={() => {
              tap();
              toggleSaved(product.sku);
            }}
            style={styles.heart}>
            <Icon name={isSaved ? 'heartFill' : 'heart'} size={16} color={isSaved ? colors.danger : colors.inkMuted} />
          </Pressable>
        </View>
        <View style={{ padding: space.md, gap: 4, flex: 1 }}>
          {product.category && (
            <Text style={font.tiny} numberOfLines={1}>
              {product.category.toUpperCase()}
            </Text>
          )}
          <Text style={[font.body, { fontWeight: '600', fontSize: 14, lineHeight: 19 }]} numberOfLines={2}>
            {product.name}
          </Text>
          <View style={{ flex: 1 }} />
          <View style={styles.bottom}>
            <View style={{ flex: 1 }}>
              <Text style={font.price} numberOfLines={1} adjustsFontSizeToFit>
                {money(product.price, product.currency)}
              </Text>
              <StockBadge inStock={product.inStock} />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Add ${product.name} to cart`}
              hitSlop={6}
              onPress={() => {
                tap();
                add(product);
              }}
              style={({ pressed }) => [styles.add, pressed && { backgroundColor: colors.brandDark }]}>
              <Icon name="plus" size={16} color={colors.white} weight="bold" />
            </Pressable>
          </View>
        </View>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, overflow: 'hidden', ...shadow },
  imageWrap: { backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  heart: { position: 'absolute', top: 8, right: 8, width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.92)', alignItems: 'center', justifyContent: 'center' },
  bottom: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, marginTop: 6 },
  add: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  stock: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  stockDot: { width: 6, height: 6, borderRadius: 3 },
});
