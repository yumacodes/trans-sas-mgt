import Constants from 'expo-constants';
import { Stack, router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Alert, Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Icon } from '@/components/Icon';
import { Button, Card, Row } from '@/components/ui';
import { PRIVACY_URL, TERMS_URL, errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCart } from '@/lib/cart';
import { useShop } from '@/lib/queries';
import { colors, font, space } from '@/lib/theme';

export default function Account() {
  const { account, signOut, deleteAccount } = useAuth();
  const { saved } = useCart();
  const shop = useShop();
  const [busy, setBusy] = useState(false);
  const info = shop.data;

  const confirmDelete = () =>
    Alert.alert(
      'Delete your account?',
      'This permanently deletes your Trans-Sas Shop account, your saved details and your sign-in. Orders already placed stay with our accounts team as business records, but are no longer linked to you. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete account',
          style: 'destructive',
          onPress: async () => {
            setBusy(true);
            try {
              await deleteAccount();
              Alert.alert('Account deleted', 'Your account and details have been removed.');
            } catch (e) {
              Alert.alert('Couldn’t delete your account', errorText(e));
            } finally {
              setBusy(false);
            }
          },
        },
      ],
    );

  const open = (url: string) => void WebBrowser.openBrowserAsync(url, { controlsColor: colors.brand });
  const digits = (v: string | null | undefined) => v?.replace(/[^\d+]/g, '') ?? '';

  return (
    <>
      <Stack.Screen options={{ title: 'Account' }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: space.xxxl }}>
        {account ? (
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{(account.fullName ?? account.email).slice(0, 1).toUpperCase()}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={font.h3} numberOfLines={1}>
                {account.fullName ?? 'Welcome'}
              </Text>
              <Text style={font.small} numberOfLines={1}>
                {account.organisation ? `${account.organisation} · ` : ''}
                {account.email}
              </Text>
            </View>
          </Card>
        ) : (
          <Card style={{ gap: space.md }}>
            <Text style={font.h2}>Sign in to order</Text>
            <Text style={font.small}>Browse freely. To place orders and track them, sign in with your email or Apple. No password needed.</Text>
            <Button title="Sign in" onPress={() => router.push('/sign-in')} />
          </Card>
        )}

        {account && !account.complete && (
          <View style={styles.banner}>
            <Icon name="info" size={18} color={colors.warning} />
            <Text style={[font.small, { flex: 1, color: colors.ink }]}>Add your name and phone number so we can confirm your orders.</Text>
          </View>
        )}

        <Card padded={false} style={{ paddingVertical: space.xs }}>
          {account && <Row icon="person" label="Your details" detail="Name, organisation, phone, address" onPress={() => router.push('/profile')} />}
          <Row icon="heart" label="Saved items" detail={saved.length ? `${saved.length} saved` : 'Nothing saved yet'} onPress={() => router.push('/saved')} />
          {account && <Row icon="receipt" label="Your orders" onPress={() => router.navigate('/orders')} />}
        </Card>

        <View style={{ gap: space.sm }}>
          <Text style={[font.tiny, { marginLeft: space.xs }]}>CONTACT US</Text>
          <Card padded={false} style={{ paddingVertical: space.xs }}>
            {info?.phone && <Row icon="phone" label="Call sales" detail={info.phone} onPress={() => void Linking.openURL(`tel:${digits(info.phone)}`)} />}
            {(info?.whatsapp || info?.phone) && <Row icon="whatsapp" label="WhatsApp" detail={info.whatsapp ?? info.phone ?? ''} onPress={() => void Linking.openURL(`https://wa.me/${digits(info.whatsapp ?? info.phone).replace(/^\+/, '')}`)} />}
            {info?.email && <Row icon="mail" label="Email" detail={info.email} onPress={() => void Linking.openURL(`mailto:${info.email}`)} />}
            {info?.address && <Row icon="location" label="Visit us" detail={info.address} onPress={() => void Linking.openURL(`https://maps.google.com/?q=${encodeURIComponent(info.address ?? '')}`)} />}
          </Card>
        </View>

        <View style={{ gap: space.sm }}>
          <Text style={[font.tiny, { marginLeft: space.xs }]}>ABOUT</Text>
          <Card padded={false} style={{ paddingVertical: space.xs }}>
            <Row icon="shield" label="Privacy policy" onPress={() => open(PRIVACY_URL)} />
            <Row icon="doc" label="Terms of sale" onPress={() => open(TERMS_URL)} />
          </Card>
        </View>

        {account && (
          <Card padded={false} style={{ paddingVertical: space.xs }}>
            <Row icon="logout" label="Sign out" onPress={() => void signOut()} />
            <Row icon="trash" label={busy ? 'Deleting…' : 'Delete account'} danger onPress={confirmDelete} />
          </Card>
        )}

        <Text style={[font.small, { textAlign: 'center', color: colors.inkSubtle }]}>
          {info?.companyName ?? 'Trans-Sas Trading & Mfg. Co. Ltd.'} · Version {Constants.expoConfig?.version ?? '1.0.0'}
        </Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  avatar: { width: 52, height: 52, borderRadius: 26, backgroundColor: colors.brand, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.white, fontSize: 22, fontWeight: '700' },
  banner: { flexDirection: 'row', gap: space.sm, alignItems: 'center', backgroundColor: colors.warningSoft, padding: space.md, borderRadius: 14 },
});
