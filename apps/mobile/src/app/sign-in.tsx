import * as AppleAuthentication from 'expo-apple-authentication';
import Constants from 'expo-constants';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, View, type TextInput } from 'react-native';
import type { AppSessionDto } from '@tsm/shared';
import { Icon } from '@/components/Icon';
import { Button, Field } from '@/components/ui';
import { ApiError, PRIVACY_URL, TERMS_URL, api, errorText } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { colors, font, radius, space } from '@/lib/theme';

const device = `${Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : 'Web'} · ${Constants.deviceName ?? 'app'}`.slice(0, 120);

export default function SignIn() {
  const { next } = useLocalSearchParams<{ next?: string }>();
  const { signIn } = useAuth();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const codeRef = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    void AppleAuthentication.isAvailableAsync().then(setAppleAvailable).catch(() => setAppleAvailable(false));
  }, []);
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const done = async (session: AppSessionDto) => {
    await signIn(session);
    router.back();
    if (next === '/checkout') router.push('/checkout');
    else if (!session.account.complete) router.push('/profile');
  };

  const sendCode = async () => {
    setError(undefined);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter an email address like name@example.com.');
    setBusy(true);
    try {
      await api('/auth/code', { method: 'POST', body: { email: email.trim() } });
      setStep('code');
      setCode('');
      setResendIn(45);
      setTimeout(() => codeRef.current?.focus(), 300);
    } catch (e) {
      setError(e instanceof ApiError ? e.fields.email ?? e.message : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const verify = async (value = code) => {
    setError(undefined);
    if (!/^\d{6}$/.test(value)) return setError('Enter the 6-digit code from the email.');
    setBusy(true);
    try {
      await done(await api<AppSessionDto>('/auth/verify', { method: 'POST', body: { email: email.trim(), code: value, device } }));
    } catch (e) {
      setError(e instanceof ApiError ? e.fields.code ?? e.message : errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const apple = async () => {
    setError(undefined);
    try {
      const credential = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      });
      if (!credential.identityToken) throw new Error('Apple didn’t return a sign-in token. Try again.');
      const fullName = credential.fullName ? AppleAuthentication.formatFullName(credential.fullName).trim() : '';
      setBusy(true);
      await done(
        await api<AppSessionDto>('/auth/apple', {
          method: 'POST',
          body: { identityToken: credential.identityToken, authorizationCode: credential.authorizationCode ?? undefined, fullName: fullName || undefined, device },
        }),
      );
    } catch (e) {
      if ((e as { code?: string }).code === 'ERR_REQUEST_CANCELED') return;
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.surface }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: space.xl, gap: space.xl, flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View style={{ alignItems: 'center', gap: space.md, marginTop: space.lg }}>
          <View style={{ width: 72, height: 72, borderRadius: 24, backgroundColor: colors.brandSoft, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={step === 'email' ? 'person' : 'mail'} size={34} color={colors.brand} />
          </View>
          <Text style={[font.title, { textAlign: 'center', fontSize: 24 }]}>{step === 'email' ? 'Sign in or create an account' : 'Check your email'}</Text>
          <Text style={[font.small, { textAlign: 'center', maxWidth: 320 }]}>
            {step === 'email' ? 'We’ll email you a 6-digit code. No password to remember.' : `We sent a code to ${email.trim()}. It expires in 10 minutes.`}
          </Text>
        </View>

        {step === 'email' ? (
          <View style={{ gap: space.lg }}>
            <Field
              label="Email address"
              value={email}
              onChangeText={setEmail}
              placeholder="you@hospital.com"
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              textContentType="emailAddress"
              autoCorrect={false}
              returnKeyType="send"
              onSubmitEditing={() => void sendCode()}
              error={error}
              autoFocus
            />
            <Button title="Email me a code" onPress={() => void sendCode()} loading={busy} />
            {appleAvailable && (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                  <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
                  <Text style={font.small}>or</Text>
                  <View style={{ flex: 1, height: 1, backgroundColor: colors.line }} />
                </View>
                <AppleAuthentication.AppleAuthenticationButton
                  buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                  buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
                  cornerRadius={radius.md}
                  style={{ height: 52 }}
                  onPress={() => void apple()}
                />
              </>
            )}
          </View>
        ) : (
          <View style={{ gap: space.lg }}>
            <Field
              ref={codeRef}
              label="6-digit code"
              value={code}
              onChangeText={(v) => {
                const digits = v.replace(/\D/g, '').slice(0, 6);
                setCode(digits);
                if (digits.length === 6) void verify(digits);
              }}
              placeholder="123456"
              keyboardType="number-pad"
              autoComplete="one-time-code"
              textContentType="oneTimeCode"
              maxLength={6}
              error={error}
              style={{ fontSize: 26, letterSpacing: 10, textAlign: 'center', fontVariant: ['tabular-nums'] }}
            />
            <Button title="Sign in" onPress={() => void verify()} loading={busy} />
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Button title="Change email" variant="ghost" onPress={() => setStep('email')} style={{ paddingHorizontal: 0, minHeight: 40 }} />
              <Button title={resendIn > 0 ? `Resend in ${resendIn}s` : 'Resend code'} variant="ghost" disabled={resendIn > 0 || busy} onPress={() => void sendCode()} style={{ paddingHorizontal: 0, minHeight: 40 }} />
            </View>
          </View>
        )}

        <View style={{ flex: 1 }} />
        <Text style={[font.small, { textAlign: 'center', fontSize: 12 }]}>
          By continuing you agree to our{' '}
          <Text style={{ color: colors.brand }} onPress={() => void WebBrowser.openBrowserAsync(TERMS_URL)}>
            terms of sale
          </Text>{' '}
          and{' '}
          <Text style={{ color: colors.brand }} onPress={() => void WebBrowser.openBrowserAsync(PRIVACY_URL)}>
            privacy policy
          </Text>
          .
        </Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
