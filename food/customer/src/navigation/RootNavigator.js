import React, { useEffect } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../context/AuthContext';
import { useCart } from '../context/CartContext';
import { useLang } from '../context/LanguageContext';
import { COLORS } from '../config';
import PhoneScreen from '../screens/PhoneScreen';
import OtpScreen from '../screens/OtpScreen';
import HomeScreen from '../screens/HomeScreen';
import StoreScreen from '../screens/StoreScreen';
import CartScreen from '../screens/CartScreen';
import CheckoutScreen from '../screens/CheckoutScreen';
import OrdersScreen from '../screens/OrdersScreen';
import OrderDetailScreen from '../screens/OrderDetailScreen';
import AccountScreen from '../screens/AccountScreen';

const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();

const headerStyle = { headerStyle: { backgroundColor: COLORS.primary }, headerTintColor: COLORS.accent, headerTitleStyle: { fontWeight: '800' } };

function MainTabs() {
  const { refresh } = useCart();
  const { t } = useLang();
  useEffect(() => {
    refresh().catch(() => {});
  }, []);

  return (
    <Tabs.Navigator
      screenOptions={({ route }) => ({
        ...headerStyle,
        tabBarActiveTintColor: COLORS.primary,
        tabBarInactiveTintColor: COLORS.muted,
        tabBarIcon: ({ color, size }) => {
          const icon = { Home: 'home', Orders: 'receipt', Account: 'person' }[route.name];
          return <Ionicons name={icon} size={size} color={color} />;
        },
      })}
    >
      <Tabs.Screen name="Home" component={HomeScreen} options={{ title: 'ET Spark' }} />
      <Tabs.Screen name="Orders" component={OrdersScreen} options={{ title: t('myOrders') }} />
      <Tabs.Screen name="Account" component={AccountScreen} options={{ title: t('customer') }} />
    </Tabs.Navigator>
  );
}

export default function RootNavigator() {
  const { isSignedIn, isLoading } = useAuth();
  const { t } = useLang();

  if (isLoading) {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.primary }}>
        <ActivityIndicator color={COLORS.accent} />
      </View>
    );
  }

  if (!isSignedIn) {
    return (
      <Stack.Navigator screenOptions={{ headerShown: false }}>
        <Stack.Screen name="Phone" component={PhoneScreen} />
        <Stack.Screen name="Otp" component={OtpScreen} />
      </Stack.Navigator>
    );
  }

  return (
    <Stack.Navigator screenOptions={headerStyle}>
      <Stack.Screen name="Main" component={MainTabs} options={{ headerShown: false }} />
      <Stack.Screen name="Store" component={StoreScreen} options={{ title: '' }} />
      <Stack.Screen name="Cart" component={CartScreen} options={{ title: t('yourBasket') }} />
      <Stack.Screen name="Checkout" component={CheckoutScreen} options={{ title: t('checkout') }} />
      <Stack.Screen name="OrderDetail" component={OrderDetailScreen} options={{ title: t('myOrders'), headerBackVisible: false }} />
    </Stack.Navigator>
  );
}
