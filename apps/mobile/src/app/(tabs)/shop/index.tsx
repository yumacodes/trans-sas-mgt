import { Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { FlatList, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { ProductCard } from '@/components/ProductCard';
import { Button, Chip, EmptyState, Loading } from '@/components/ui';
import { errorText } from '@/lib/api';
import { useProducts, useShop } from '@/lib/queries';
import { colors, font, space } from '@/lib/theme';

const SORTS = [
  { key: 'name', label: 'A–Z' },
  { key: 'low', label: 'Price: low to high' },
  { key: 'high', label: 'Price: high to low' },
] as const;
type Sort = (typeof SORTS)[number]['key'];

export default function Shop() {
  const params = useLocalSearchParams<{ category?: string }>();
  const { width } = useWindowDimensions();
  const products = useProducts();
  const shop = useShop();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(params.category ?? null);
  const [sort, setSort] = useState<Sort>('name');
  const [inStockOnly, setInStockOnly] = useState(false);

  useEffect(() => {
    if (params.category) setCategory(params.category);
  }, [params.category]);

  const columns = width >= 700 ? 3 : 2;
  const results = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const list = (products.data ?? []).filter((p) => {
      if (category && p.category !== category) return false;
      if (inStockOnly && !p.inStock) return false;
      if (!words.length) return true;
      const text = `${p.name} ${p.sku} ${p.brand ?? ''} ${p.model ?? ''} ${p.category ?? ''} ${p.description ?? ''}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    if (sort === 'low') list.sort((a, b) => Number(a.price) - Number(b.price));
    else if (sort === 'high') list.sort((a, b) => Number(b.price) - Number(a.price));
    return list;
  }, [products.data, query, category, sort, inStockOnly]);

  const nextSort = () => setSort(SORTS[(SORTS.findIndex((s) => s.key === sort) + 1) % SORTS.length]!.key);

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Shop',
          headerSearchBarOptions: {
            placeholder: 'Search products',
            hideWhenScrolling: false,
            onChangeText: (e) => setQuery(e.nativeEvent.text),
            onCancelButtonPress: () => setQuery(''),
          },
        }}
      />
      <FlatList
        key={columns}
        data={products.isLoading || products.isError ? [] : results}
        numColumns={columns}
        keyExtractor={(p) => p.sku}
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        columnWrapperStyle={{ gap: space.md, paddingHorizontal: space.lg }}
        contentContainerStyle={{ gap: space.md, paddingBottom: space.xxxl }}
        refreshControl={<RefreshControl refreshing={products.isRefetching} onRefresh={() => void products.refetch()} tintColor={colors.brand} />}
        ListHeaderComponent={
          <View style={{ gap: space.md, paddingTop: space.sm }}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space.sm, paddingHorizontal: space.lg }}>
              <Chip label="All" active={!category} onPress={() => setCategory(null)} />
              {(shop.data?.categories ?? []).map((c) => (
                <Chip key={c.name} label={c.name} active={category === c.name} onPress={() => setCategory(category === c.name ? null : c.name)} />
              ))}
            </ScrollView>
            <View style={styles.toolbar}>
              <Text style={font.small}>
                {products.isLoading ? 'Loading…' : `${results.length} product${results.length === 1 ? '' : 's'}`}
              </Text>
              <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Chip label="In stock" active={inStockOnly} onPress={() => setInStockOnly((v) => !v)} />
                <Chip label={SORTS.find((s) => s.key === sort)!.label} onPress={nextSort} />
              </View>
            </View>
          </View>
        }
        renderItem={({ item }) => (
          <View style={{ flex: 1 / columns }}>
            <ProductCard product={item} />
          </View>
        )}
        ListEmptyComponent={
          products.isLoading ? (
            <Loading />
          ) : products.isError ? (
            <EmptyState icon="info" title="Couldn't load the shop" body={errorText(products.error)} action={<Button title="Try again" onPress={() => void products.refetch()} />} />
          ) : (
            <EmptyState
              icon="search"
              title="No matches"
              body="Try another word or category. We can also source items that aren't listed: ask us from the Account tab."
              action={
                query || category || inStockOnly ? (
                  <Button
                    title="Clear filters"
                    variant="secondary"
                    onPress={() => {
                      setCategory(null);
                      setInStockOnly(false);
                    }}
                  />
                ) : undefined
              }
            />
          )
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, gap: space.sm, flexWrap: 'wrap' },
});
