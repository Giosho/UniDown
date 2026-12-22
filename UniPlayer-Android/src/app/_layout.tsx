import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { Opening } from '@/opening';

export default function RootLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#16161C' } }} />
      <Opening />
    </>
  );
}
