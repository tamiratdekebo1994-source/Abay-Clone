import * as SecureStore from 'expo-secure-store';

// Session lives in the device keychain. Tokens never go in plain storage.
export async function saveSession(accessToken, user) {
  await SecureStore.setItemAsync('accessToken', accessToken);
  await SecureStore.setItemAsync('user', JSON.stringify(user));
}

export async function loadSession() {
  const accessToken = await SecureStore.getItemAsync('accessToken');
  if (!accessToken) return null;
  const raw = await SecureStore.getItemAsync('user');
  return { accessToken, user: raw ? JSON.parse(raw) : null };
}

export async function clearSession() {
  await SecureStore.deleteItemAsync('accessToken');
  await SecureStore.deleteItemAsync('user');
}
