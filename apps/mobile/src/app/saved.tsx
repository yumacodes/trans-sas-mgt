import { router } from 'expo-router';
import { FlatList, View } from 'react-native';
import { ProductCard } from '@/components/ProductCard';
import { Button, EmptyState, Loading } from '@/components/ui';
import { useCart } from '@/lib/cart';
import { useProducts } from '@/lib/queries';
import { space } from '@/lib/theme';

export default function Saved() {
  const { saved } = useCart();
  const products = useProducts();
  const list = (products.data ?? []).filter((p) => saved.includes(p.sku));
  return (
    <FlatList
      data={list}
      numColumns={2}
      keyExtractor={(p) => p.sku}
      contentInsetAdjustmentBehavior="automatic"
      columnWrapperStyle={{ gap: space.md }}
      contentContainerStyle={{ padding: space.lg, gap: space.md, flexGrow: 1 }}
      renderItem={({ item }) => (
        <View style={{ flex: 1 / 2 }}>
          <ProductCard product={item} />
        </View>
      )}
      ListEmptyComponent={
        products.isLoading ? (
          <Loading />
        ) : (
          <EmptyState icon="heart" title="Nothing saved yet" body="Tap the heart on any product to keep it here for later." action={<Button title="Browse the shop" onPress={() => router.navigate('/shop')} />} />
        )
      }
    />
  );
}
