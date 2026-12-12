import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAuth } from '../context/AuthContext';
import { useLang } from '../context/LanguageContext';
import { LANGUAGES } from '../i18n';
import { COLORS } from '../config';

export default function AccountScreen() {
  const { user, signOut } = useAuth();
  const { t, lang, setLang } = useLang();
  return (
    <View style={styles.container}>
      <View style={styles.card}>
        <Text style={styles.name}>{user?.fullName || t('customer')}</Text>
        <Text style={styles.meta}>{user?.phone || ''}</Text>
      </View>

      <View style={styles.card}>
        <Text style={styles.label}>{t('language')}</Text>
        <View style={styles.segment}>
          {LANGUAGES.map((l) => (
            <Pressable key={l.code} onPress={() => setLang(l.code)} style={[styles.segmentItem, lang === l.code && styles.segmentActive]}>
              <Text style={[styles.segmentText, lang === l.code && styles.segmentTextActive]}>{l.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      <Pressable style={styles.button} onPress={signOut}>
        <Text style={styles.buttonText}>{t('signOut')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.background, padding: 16 },
  card: { backgroundColor: COLORS.white, borderRadius: 14, padding: 18, marginBottom: 16 },
  name: { fontSize: 20, fontWeight: '800', color: COLORS.text },
  meta: { color: COLORS.muted, marginTop: 4 },
  label: { fontWeight: '700', color: COLORS.text, marginBottom: 10 },
  segment: { flexDirection: 'row', backgroundColor: COLORS.background, borderRadius: 10, padding: 4 },
  segmentItem: { flex: 1, padding: 10, borderRadius: 8, alignItems: 'center' },
  segmentActive: { backgroundColor: COLORS.primary },
  segmentText: { fontWeight: '700', color: COLORS.muted },
  segmentTextActive: { color: COLORS.accent },
  button: { backgroundColor: COLORS.primary, borderRadius: 12, padding: 16, alignItems: 'center' },
  buttonText: { color: COLORS.accent, fontWeight: '800' },
});
