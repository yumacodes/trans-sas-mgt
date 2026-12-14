import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text } from 'react-native';
import type { AppAccountDto } from '@tsm/shared';
import { Button, Card, Field } from '@/components/ui';
import { ApiError, api, errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { colors, font, space } from '@/lib/theme';

export default function Profile() {
  const { account, setAccount } = useAuth();
  const [form, setForm] = useState({
    fullName: account?.fullName ?? '',
    organisation: account?.organisation ?? '',
    phone: account?.phone ?? '',
    address: account?.address ?? '',
    taxId: account?.taxId ?? '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  if (!account) return null;

  const save = async () => {
    setErrors({});
    setBusy(true);
    try {
      const body = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()]));
      setAccount(await api<AppAccountDto>('/me', { method: 'PUT', body }));
      router.back();
    } catch (e) {
      setErrors(e instanceof ApiError && Object.keys(e.fields).length ? e.fields : { form: errorText(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <ScrollView contentInsetAdjustmentBehavior="automatic" keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: space.lg, gap: space.lg, paddingBottom: space.xxxl }}>
        <Text style={font.small}>We use these details on your proforma invoices and to arrange delivery. Signed in as {account.email}.</Text>
        <Card style={{ gap: space.lg }}>
          <Field label="Full name" value={form.fullName} onChangeText={set('fullName')} autoComplete="name" textContentType="name" error={errors.fullName} maxLength={120} />
          <Field label="Phone number" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" placeholder="024 000 0000" error={errors.phone} maxLength={40} />
          <Field label="Hospital, clinic or company (optional)" value={form.organisation} onChangeText={set('organisation')} autoComplete="organization" textContentType="organizationName" error={errors.organisation} maxLength={160} />
          <Field label="Address (optional)" value={form.address} onChangeText={set('address')} multiline placeholder="Used as your default delivery address" error={errors.address} maxLength={500} />
          <Field label="Tax ID / Ghana Card (optional)" value={form.taxId} onChangeText={set('taxId')} autoCapitalize="characters" hint="Printed on your invoices if your organisation needs it." error={errors.taxId} maxLength={40} />
        </Card>
        {errors.form && <Text style={{ color: colors.danger }}>{errors.form}</Text>}
        <Button title="Save" onPress={() => void save()} loading={busy} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
