import React, { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { authApi } from '../api/marketplace';
import { errorMessage } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { clearSession, saveSession } from '../api/session';
import { COLORS } from '../config';

// Step 1: the 6-digit code. Step 2 (new customers only): their name.
export default function OtpScreen({ route }) {
  const { phone, mode } = route.params;
  const { signIn } = useAuth();
  const [step, setStep] = useState('code');
  const [code, setCode] = useState('');
  const [fullName, setFullName] = useState('');
  const [verificationToken, setVerificationToken] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Signs in with the token, then checks the account is a customer account.
  // The token is stored first so the profile request can use it, but the app only
  // switches to the signed-in screens once the account has been checked.
  const finish = async (accessToken) => {
    await saveSession(accessToken, null);
    try {
      const { data } = await authApi.me();
      if (data.data.role !== 'CUSTOMER') {
        await clearSession();
        setError('This number belongs to a store or driver account. Use the ET Spark app or web panel.');
        return;
      }
      await signIn(accessToken, data.data);
    } catch (err) {
      await clearSession();
      setError(errorMessage(err));
    }
  };

  const verify = async () => {
    setBusy(true);
    setError('');
    try {
      if (mode === 'login') {
        const { data } = await authApi.verifyLogin(phone, code);
        await finish(data.data.accessToken);
      } else {
        const { data } = await authApi.verifyRegister(phone, code);
        setVerificationToken(data.data.verificationToken);
        setStep('name');
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const createAccount = async () => {
    setBusy(true);
    setError('');
    try {
      const { data } = await authApi.completeRegister({ verificationToken, fullName: fullName.trim(), role: 'CUSTOMER' });
      await finish(data.data.accessToken);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (step === 'name') {
    return (
      <View style={styles.container}>
        <Text style={styles.title}>What should we call you?</Text>
        <TextInput style={styles.input} value={fullName} onChangeText={setFullName} placeholder="Full name" autoFocus />
        {error ? <Text style={styles.error}>{error}</Text> : null}
        <Pressable style={[styles.button, (busy || !fullName.trim()) && styles.disabled]} onPress={createAccount} disabled={busy || !fullName.trim()}>
          {busy ? <ActivityIndicator color={COLORS.primary} /> : <Text style={styles.buttonText}>Create account</Text>}
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Enter your code</Text>
      <Text style={styles.subtitle}>Sent to {phone}</Text>
      <TextInput
        style={[styles.input, styles.code]}
        value={code}
        onChangeText={(v) => setCode(v.replace(/\D/g, ''))}
        keyboardType="number-pad"
        maxLength={6}
        autoFocus
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable style={[styles.button, (busy || code.length < 6) && styles.disabled]} onPress={verify} disabled={busy || code.length < 6}>
        {busy ? <ActivityIndicator color={COLORS.primary} /> : <Text style={styles.buttonText}>Verify</Text>}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.primary, padding: 24, justifyContent: 'center' },
  title: { fontSize: 24, fontWeight: '800', color: COLORS.white, textAlign: 'center' },
  subtitle: { color: COLORS.white, opacity: 0.8, textAlign: 'center', marginTop: 4, marginBottom: 20 },
  input: { backgroundColor: COLORS.white, borderRadius: 12, padding: 14, fontSize: 16, marginTop: 20, marginBottom: 12 },
  code: { textAlign: 'center', fontSize: 28, letterSpacing: 8 },
  button: { backgroundColor: COLORS.accent, borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 8 },
  buttonText: { color: COLORS.primary, fontWeight: '800', fontSize: 16 },
  disabled: { opacity: 0.6 },
  error: { color: '#FECACA', marginBottom: 8, textAlign: 'center' },
});
