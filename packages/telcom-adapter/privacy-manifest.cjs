const { AndroidConfig, IOSConfig } = require('expo/config-plugins')

/**
 * What the calling path sends off the device, as Apple's privacy manifest
 * categories. It is a starting point for the app's own PrivacyInfo.xcprivacy,
 * merged into it by Expo at prebuild - not a statement about your app, which
 * may collect more (call recordings are audio data, for example) and is the
 * only party that can say so.
 *
 * - Device ID: the push token and installation id registered with your backend
 *   (and from there with Duplex) so a call can ring the phone.
 * - User ID: your user id, sent so the call reaches the right person.
 *
 * Both are linked to the user, used only for app functionality, never for
 * tracking. No "required reason" API is declared: this package and the native
 * calling module call none (checked by reading their sources).
 */
const COLLECTED = [
  {
    NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeDeviceID',
    NSPrivacyCollectedDataTypeLinked: true,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  },
  {
    NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataTypeUserID',
    NSPrivacyCollectedDataTypeLinked: true,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  },
]

function withPrivacyManifest(config) {
  const merged = IOSConfig.PrivacyInfo.mergePrivacyInfo(config.ios?.privacyManifests ?? {}, {
    NSPrivacyCollectedDataTypes: COLLECTED,
  })
  config.ios = { ...config.ios, privacyManifests: merged }
  // Registered here as well as by Expo, because a plugin that runs after Expo
  // has looked for `privacyManifests` would otherwise be ignored. Merging into
  // the same file twice changes nothing.
  return IOSConfig.PrivacyInfo.withPrivacyInfo(config)
}

/**
 * The native module declares CAMERA for every app. An audio-only app has no use
 * for it, and an unused permission is something Google Play review and the Data
 * safety form then have to explain. Blocking it removes it from the merged manifest.
 */
function withoutCameraPermission(config) {
  return AndroidConfig.Permissions.withBlockedPermissions(config, 'android.permission.CAMERA')
}

module.exports = { COLLECTED, withPrivacyManifest, withoutCameraPermission }
