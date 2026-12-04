import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { useDispatch } from 'react-redux';

import { useAuthTheme } from '@/hooks/use-auth-theme';
import { authService } from '@/services/endpoints';
import {
  getSocialAuthErrorMessage,
  isAppleSignInAvailable,
  isSocialAuthCancellation,
  signInWithApple,
  signInWithGoogle,
  type SocialSignInResult,
} from '@/services/socialAuth';
import { loginFailure, loginStart, loginSuccess } from '@/store/authSlice';

const SHOW_APPLE_SIGN_IN = Constants.expoConfig?.extra?.appleSignInEnabled === true;
type Provider = 'google' | 'apple';

const PROVIDER_LABEL: Record<Provider, string> = {
  google: 'Google',
  apple: 'Apple',
};

function GoogleMark() {
  return (
    <Svg width={25} height={25} viewBox="0 0 48 48" accessibilityLabel="Google">
      <Path
        fill="#4285F4"
        d="M47.5 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h13.22a11.3 11.3 0 0 1-4.9 7.42v6.05h7.94c4.65-4.28 7.24-10.58 7.24-17.94Z"
      />
      <Path
        fill="#34A853"
        d="M24 48c6.62 0 12.18-2.2 16.26-5.96l-7.94-6.05c-2.2 1.48-5.02 2.36-8.32 2.36-6.4 0-11.82-4.32-13.76-10.13H2.05v6.24A24 24 0 0 0 24 48Z"
      />
      <Path
        fill="#FBBC05"
        d="M10.24 28.22a14.4 14.4 0 0 1 0-8.44v-6.24H2.05a24 24 0 0 0 0 20.92l8.19-6.24Z"
      />
      <Path
        fill="#EA4335"
        d="M24 9.65c3.6 0 6.84 1.24 9.39 3.68l7.03-7.03C36.17 2.34 30.62 0 24 0A24 24 0 0 0 2.05 13.54l8.19 6.24C12.18 13.97 17.6 9.65 24 9.65Z"
      />
    </Svg>
  );
}

export function SocialAuthRow({
  caption = 'Or continue with',
  role = 'patient',
  profession = '',
}: {
  caption?: string;
  role?: string;
  profession?: string;
}) {
  const auth = useAuthTheme();
  const dispatch = useDispatch();
  const [appleAvailable, setAppleAvailable] = useState(false);
  const [pending, setPending] = useState<Provider | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (SHOW_APPLE_SIGN_IN) {
      isAppleSignInAvailable().then(setAppleAvailable).catch(() => {});
    }
  }, []);

  const completeSignIn = async (provider: Provider) => {
    if (pending) return;

    setError('');
    setPending(provider);
    dispatch(loginStart());

    try {
      const result: SocialSignInResult = provider === 'google'
        ? await signInWithGoogle()
        : await signInWithApple();
      const token = await result.credential.user.getIdToken(true);
      const data = await authService.socialLogin(
        {
          role,
          profession: profession || undefined,
          firstname: result.displayName?.givenName || undefined,
          lastname: result.displayName?.familyName || undefined,
        },
        token,
      );

      const profile = data?.user;
      dispatch(loginSuccess({
        user: {
          ...profile,
          id: profile?.id ?? 0,
          uid: profile?.uid || result.credential.user.uid,
          email: profile?.email || result.credential.user.email || '',
          phone: profile?.phone || '',
          role: profile?.role || role,
          firstname: profile?.firstname || result.displayName?.givenName || undefined,
          lastname: profile?.lastname || result.displayName?.familyName || undefined,
          profession: profile?.profession
            || profile?.doc_profile?.profession
            || profession
            || undefined,
        },
        token,
      }));
    } catch (err: any) {
      if (isSocialAuthCancellation(err)) {
        dispatch(loginFailure(''));
      } else {
        const message = getSocialAuthErrorMessage(err);
        setError(message);
        dispatch(loginFailure(message));
      }
    } finally {
      setPending(null);
    }
  };

  const providers: Provider[] = appleAvailable && SHOW_APPLE_SIGN_IN
    ? ['google', 'apple']
    : ['google'];

  return (
    <View style={styles.wrap}>
      <View style={styles.lineRow}>
        <View style={[styles.line, { backgroundColor: auth.divider }]} />
        <Text style={[styles.caption, { color: auth.muted }]}>{caption}</Text>
        <View style={[styles.line, { backgroundColor: auth.divider }]} />
      </View>
      <View style={styles.buttons}>
        {providers.map((provider) => (
          <Pressable
            key={provider}
            accessibilityRole="button"
            accessibilityLabel={`Continue with ${PROVIDER_LABEL[provider]}`}
            accessibilityState={{ disabled: pending !== null, busy: pending === provider }}
            disabled={pending !== null}
            onPress={() => completeSignIn(provider)}
            style={({ pressed }) => [
              styles.button,
              { borderColor: auth.isDark ? auth.divider : '#DADCE0' },
              pressed && styles.pressed,
              pending !== null && pending !== provider && styles.disabled,
            ]}
          >
            {pending === provider ? (
              <ActivityIndicator size="small" color={auth.accent} />
            ) : provider === 'google' ? (
              <GoogleMark />
            ) : (
              <Ionicons name="logo-apple" size={25} color="#000000" />
            )}
            <Text style={styles.buttonLabel}>Continue with {PROVIDER_LABEL[provider]}</Text>
          </Pressable>
        ))}
      </View>
      {error ? <Text style={[styles.error, { color: auth.error }]}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginTop: 18 },
  lineRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  line: { flex: 1, height: 1 },
  caption: { fontSize: 13 },
  buttons: { gap: 12 },
  button: {
    width: '100%',
    minHeight: 54,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    paddingHorizontal: 18,
    borderRadius: 12,
    borderWidth: 1,
    backgroundColor: '#FFFFFF',
  },
  buttonLabel: { color: '#202124', fontSize: 16, fontWeight: '600' },
  pressed: { backgroundColor: '#F8F9FA' },
  disabled: { opacity: 0.6 },
  error: { marginTop: 10, fontSize: 12, textAlign: 'center', lineHeight: 17 },
});
