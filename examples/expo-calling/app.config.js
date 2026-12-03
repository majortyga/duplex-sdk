const enablePush = process.env.EXPO_PUBLIC_ENABLE_VOIP_PUSH === 'true'

module.exports = {
  expo: {
    name: 'Duplex Calling',
    slug: 'duplex-calling',
    scheme: 'duplexcalling',
    version: '0.1.0',
    platforms: ['ios', 'android'],
    ios: { bundleIdentifier: 'com.duplex.callingexample' },
    android: {
      package: 'com.duplex.callingexample',
      ...(process.env.CALLING_GOOGLE_SERVICES_FILE
        ? { googleServicesFile: process.env.CALLING_GOOGLE_SERVICES_FILE }
        : {}),
    },
    plugins: [
      '@duplex-sdk/react-native',
      ['@duplex-sdk/telcom-adapter', { enableVoIPPush: enablePush }],
      'expo-secure-store',
    ],
  },
}
