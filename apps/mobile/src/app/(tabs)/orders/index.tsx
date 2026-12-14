import { Link, Stack, router } from 'expo-router';
import { FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { ProductImage } from '@/components/ProductCard';
import { Button, EmptyState, Loading, StagePill } from '@/components/ui';
import { errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { money, shortDate } from '@/lib/format';
import { useOrders } from '@/lib/queries';
import { colors, font, radius, shadow, space } from '@/lib/theme';

export default function Orders() {
  const { account } = useAuth();
  const orders = useOrders();

  if (!account) {
    return (
      <>
        <Stack.Screen options={{ title: 'Orders' }} />
        <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ flexGrow: 1 }}>
          <EmptyState icon="truck" title="Track your orders" body="Sign in to place orders, follow them from confirmation to delivery, and download your proforma invoices." action={<Button title="Sign in" onPress={() => router.push('/sign-in')} />} />
        </ScrollView>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Orders' }} />
      <FlatList
        data={orders.data ?? []}
        keyExtractor={(o) => o.id}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: space.lg, gap: space.md, flexGrow: 1 }}
        refreshControl={<RefreshControl refreshing={orders.isRefetching} onRefresh={() => void orders.refetch()} tintColor={colors.brand} />}
        renderItem={({ item }) => (
          <Link href={{ pathname: '/orders/[id]', params: { id: item.id } }} asChild>
            <Pressable style={({ pressed }) => [styles.card, pressed && { opacity: 0.9 }]} accessibilityLabel={`Order ${item.reference}, ${item.stage}`}>
              <ProductImage uri={item.firstImage} size={64} />
              <View style={{ flex: 1, gap: 4 }}>
                <View style={styles.between}>
                  <Text style={font.h3}>{item.reference}</Text>
                  <Icon name="chevronRight" size={14} color={colors.inkSubtle} />
                </View>
                <Text style={font.small}>
                  {shortDate(item.placedAt)} · {item.itemCount} item{item.itemCount === 1 ? '' : 's'}
                </Text>
                <View style={[styles.between, { marginTop: 4 }]}>
                  <StagePill stage={item.stage} />
                  <Text style={font.price}>{money(item.total, item.currency)}</Text>
                </View>
              </View>
            </Pressable>
          </Link>
        )}
        ListEmptyComponent={
          orders.isLoading ? (
            <Loading />
          ) : orders.isError ? (
            <EmptyState icon="info" title="Couldn't load your orders" body={errorText(orders.error)} action={<Button title="Try again" onPress={() => void orders.refetch()} />} />
          ) : (
            <EmptyState icon="receipt" title="No orders yet" body="When you place an order it shows here, with each step until delivery." action={<Button title="Browse the shop" onPress={() => router.navigate('/shop')} />} />
          )
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', gap: space.md, backgroundColor: colors.surface, borderRadius: radius.lg, padding: space.md, ...shadow },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
});
