import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { authApi } from '../api/marketplace';
import { errorMessage } from '../api/client';
import { useLang } from '../context/LanguageContext';
import { COLORS } from '../config';

// New numbers go on to sign-up (name), known numbers go straight to the code.
export default function PhoneScreen({ navigation }) {
  const { t } = useLang();
  const [phone, setPhone] = useState('+251');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const sendCode = async () => {
    setBusy(true);
    setError('');
    try {
      let mode = 'login';
      try {
        await authApi.requestOtp(phone.trim(), 'LOGIN');
      } catch (err) {
        if (err.response?.status !== 404) throw err;
        await authApi.requestOtp(phone.trim(), 'REGISTER');
        mode = 'register';
      }
      navigation.navigate('Otp', { phone: phone.trim(), mode });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.brand}>ET Spark</Text>
      <Text style={styles.tagline}>{t('tagline')}</Text>

      <Text style={styles.label}>{t('phoneLabel')}</Text>
      <TextInput
        style={styles.input}
        value={phone}
        onChangeText={setPhone}
        keyboardType="phone-pad"
        placeholder={t('phonePlaceholder')}
        autoComplete="tel"
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}

      <Pressable style={[styles.button, busy && styles.disabled]} onPress={sendCode} disabled={busy}>
        {busy ? <ActivityIndicator color={COLORS.primary} /> : <Text style={styles.buttonText}>{t('sendCode')}</Text>}
      </Pressable>
      <Text style={styles.hint}>{t('codeHint')}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.primary, padding: 24, justifyContent: 'center' },
  brand: { fontSize: 42, fontWeight: '900', color: COLORS.accent, textAlign: 'center' },
  tagline: { color: COLORS.white, textAlign: 'center', marginBottom: 36, marginTop: 4 },
  label: { color: COLORS.white, fontWeight: '600', marginBottom: 6 },
  input: { backgroundColor: COLORS.white, borderRadius: 12, padding: 14, fontSize: 16, marginBottom: 12 },
  button: { backgroundColor: COLORS.accent, borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 8 },
  buttonText: { color: COLORS.primary, fontWeight: '800', fontSize: 16 },
  disabled: { opacity: 0.6 },
  error: { color: '#FECACA', marginBottom: 8 },
  hint: { color: COLORS.white, opacity: 0.7, textAlign: 'center', marginTop: 16, fontSize: 13 },
});
