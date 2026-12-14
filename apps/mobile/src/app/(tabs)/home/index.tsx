import { Image } from 'expo-image';
import logo from '@/assets/images/logo-wordmark.png';
import { Link, Stack, router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { ProductCard } from '@/components/ProductCard';
import { Button, EmptyState, Loading, SectionTitle, tap } from '@/components/ui';
import { errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useProducts, useShop } from '@/lib/queries';
import { colors, font, radius, space } from '@/lib/theme';

const CATEGORY_ICONS: IconName[] = ['medical', 'box', 'wrench', 'sparkles', 'shield', 'grid'];

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function Home() {
  const { width } = useWindowDimensions();
  const { account } = useAuth();
  const shop = useShop();
  const products = useProducts();
  const list = products.data ?? [];
  const featured = useMemo(() => [...list].filter((p) => p.images.length).slice(0, 10), [list]);
  const inStock = useMemo(() => list.filter((p) => p.inStock).slice(0, 6), [list]);
  const cardWidth = Math.min(200, (width - space.lg * 2 - space.md) / 2.2);
  const gridCard = (Math.min(width, 900) - space.lg * 2 - space.md) / 2;
  const firstName = account?.fullName?.split(' ')[0];

  return (
    <>
      <Stack.Screen options={{ title: 'Trans-Sas', headerLargeTitleEnabled: false, headerTitle: () => <Image source={logo} style={{ width: 168, height: 31 }} contentFit="contain" accessibilityLabel="Trans-Sas" /> }} />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={<RefreshControl refreshing={products.isRefetching} onRefresh={() => void Promise.all([products.refetch(), shop.refetch()])} tintColor={colors.brand} />}
        contentContainerStyle={{ paddingBottom: space.xxxl }}>
        <View style={styles.pad}>
          <Text style={font.small}>{firstName ? `${greeting()}, ${firstName}` : greeting()}</Text>
          <Text style={[font.title, { marginTop: 2 }]}>Medical equipment, delivered.</Text>

          <Pressable
            accessibilityRole="search"
            accessibilityLabel="Search products"
            onPress={() => {
              tap();
              router.navigate('/shop');
            }}
            style={styles.search}>
            <Icon name="search" size={18} color={colors.inkSubtle} />
            <Text style={{ color: colors.inkSubtle, fontSize: 16 }}>Search beds, monitors, lab supplies…</Text>
          </Pressable>

          <View style={styles.hero}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={styles.heroKicker}>FOR CLINICS & HOSPITALS</Text>
              <Text style={styles.heroTitle}>Order online, pay when we confirm</Text>
              <Text style={styles.heroBody}>Delivery across Ghana or pickup in Accra. Pay by MoMo, bank transfer or on delivery.</Text>
            </View>
            <View style={styles.heroBadge}>
              <Icon name="truck" size={30} color={colors.white} />
            </View>
          </View>
        </View>

        {(shop.data?.categories.length ?? 0) > 0 && (
          <View style={{ marginTop: space.xl }}>
            <View style={styles.pad}>
              <SectionTitle title="Categories" action="See all" onAction={() => router.navigate('/shop')} />
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md }}>
              {shop.data!.categories.map((c, i) => (
                <Link key={c.name} href={{ pathname: '/shop', params: { category: c.name } }} asChild>
                  <Pressable style={styles.category} accessibilityLabel={`${c.name}, ${c.count} products`}>
                    <View style={styles.categoryIcon}>
                      <Icon name={CATEGORY_ICONS[i % CATEGORY_ICONS.length]!} size={22} color={colors.brand} />
                    </View>
                    <Text style={[font.small, { color: colors.ink, fontWeight: '600', textAlign: 'center' }]} numberOfLines={2}>
                      {c.name}
                    </Text>
                  </Pressable>
                </Link>
              ))}
            </ScrollView>
          </View>
        )}

        {products.isLoading ? (
          <Loading />
        ) : products.isError ? (
          <EmptyState icon="info" title="Couldn't load the shop" body={errorText(products.error)} action={<Button title="Try again" onPress={() => void products.refetch()} />} />
        ) : list.length === 0 ? (
          <EmptyState icon="box" title="The shop is being stocked" body="Products will appear here soon. Contact us for anything you need in the meantime." />
        ) : (
          <>
            {featured.length > 0 && (
              <View style={{ marginTop: space.xxl }}>
                <View style={styles.pad}>
                  <SectionTitle title="Featured" action="Shop all" onAction={() => router.navigate('/shop')} />
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: space.lg, gap: space.md, paddingBottom: space.sm }}>
                  {featured.map((p) => (
                    <ProductCard key={p.sku} product={p} width={cardWidth} />
                  ))}
                </ScrollView>
              </View>
            )}

            {inStock.length > 0 && (
              <View style={[styles.pad, { marginTop: space.xxl }]}>
                <SectionTitle title="Ready to ship" />
                <View style={styles.grid}>
                  {inStock.map((p) => (
                    <View key={p.sku} style={{ width: gridCard }}>
                      <ProductCard product={p} />
                    </View>
                  ))}
                </View>
              </View>
            )}
          </>
        )}

        <View style={[styles.pad, { marginTop: space.xxl }]}>
          <View style={styles.help}>
            <Icon name="phone" size={22} color={colors.brand} />
            <View style={{ flex: 1 }}>
              <Text style={font.h3}>Need something not listed?</Text>
              <Text style={font.small}>We source equipment and spares on request. Talk to our sales team.</Text>
            </View>
            <Button title="Contact" variant="secondary" onPress={() => router.navigate('/account')} style={{ minHeight: 40, paddingHorizontal: 14 }} />
          </View>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  pad: { paddingHorizontal: space.lg },
  search: { marginTop: space.lg, flexDirection: 'row', alignItems: 'center', gap: space.sm, height: 50, borderRadius: radius.md, backgroundColor: colors.surface, paddingHorizontal: space.lg, borderWidth: 1, borderColor: colors.line },
  hero: { marginTop: space.lg, borderRadius: radius.xl, backgroundColor: colors.brand, padding: space.xl, flexDirection: 'row', alignItems: 'center', gap: space.lg, overflow: 'hidden' },
  heroKicker: { color: '#B9BDF0', fontSize: 11, fontWeight: '700', letterSpacing: 1 },
  heroTitle: { color: colors.white, fontSize: 20, fontWeight: '700', letterSpacing: -0.3 },
  heroBody: { color: '#D9DBF7', fontSize: 13, lineHeight: 18 },
  heroBadge: { width: 60, height: 60, borderRadius: 30, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  category: { width: 84, alignItems: 'center', gap: 8 },
  categoryIcon: { width: 64, height: 64, borderRadius: 22, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.line },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  help: { flexDirection: 'row', alignItems: 'center', gap: space.md, backgroundColor: colors.brandSoft, borderRadius: radius.lg, padding: space.lg },
});
