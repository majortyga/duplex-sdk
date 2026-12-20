const {
  createRunOncePlugin,
  withInfoPlist,
  withEntitlementsPlist,
  withGradleProperties,
  withPodfileProperties,
  withXcodeProject,
} = require('expo/config-plugins')
const telecom = require('@duplex-sdk/expo-callkit-telecom/app.plugin.js')
const { withPrivacyManifest, withoutCameraPermission } = require('./privacy-manifest.cjs')
const { name, version } = require('./package.json')

function withTelcom(config, options = {}) {
  const {
    enableVoIPPush = false,
    supportsVideo = true,
    includesCallsInRecents = false,
    incomingCallTimeout = 45,
    outgoingCallTimeout = 60,
    fulfillAnswerCallTimeout = 30,
    androidEventReceiver,
    privacyManifest = true,
  } = options
  for (const [key, value] of Object.entries({
    supportsVideo,
    includesCallsInRecents,
    enableVoIPPush,
    privacyManifest,
  })) {
    if (typeof value !== 'boolean') throw new TypeError(`Telcom ${key} must be a boolean.`)
  }
  for (const [key, value] of Object.entries({
    incomingCallTimeout,
    outgoingCallTimeout,
    fulfillAnswerCallTimeout,
  })) {
    if (!Number.isSafeInteger(value) || value < 1 || value > 300) {
      throw new TypeError(`Telcom ${key} must be an integer from 1 to 300 seconds.`)
    }
  }
  const originalBackground = config.ios?.infoPlist?.UIBackgroundModes
  const originalPush = config.ios?.entitlements?.['aps-environment']
  if (!enableVoIPPush) {
    // Expo executes the latest registered mod first. Register these before
    // composing Telecom so the opt-out runs after its default configuration.
    config = withInfoPlist(config, (next) => {
      if (!Array.isArray(originalBackground) || !originalBackground.includes('voip')) {
        next.modResults.UIBackgroundModes = next.modResults.UIBackgroundModes?.filter(
          (mode) => mode !== 'voip',
        )
      }
      return next
    })
    config = withEntitlementsPlist(config, (next) => {
      if (originalPush === undefined) delete next.modResults['aps-environment']
      return next
    })
  }
  // Audio-only apps should not ship a camera permission they never use.
  if (options.supportsVideo === false) config = withoutCameraPermission(config)
  if (privacyManifest) config = withPrivacyManifest(config)
  config = withGradleProperties(config, (next) => {
    const key = 'android.minSdkVersion'
    const property = next.modResults.find((entry) => entry.type === 'property' && entry.key === key)
    if (property === undefined) next.modResults.push({ type: 'property', key, value: '26' })
    else if (Number(property.value) < 26) property.value = '26'
    return next
  })
  config = withPodfileProperties(config, (next) => {
    const key = 'ios.deploymentTarget'
    if (Number(next.modResults[key] ?? 0) < 16) next.modResults[key] = '16.0'
    return next
  })
  config = withXcodeProject(config, (next) => {
    for (const entry of Object.values(next.modResults.pbxXCBuildConfigurationSection())) {
      const settings = entry?.buildSettings
      if (settings && Number(settings.IPHONEOS_DEPLOYMENT_TARGET) < 16) {
        settings.IPHONEOS_DEPLOYMENT_TARGET = '16.0'
      }
    }
    return next
  })
  return (telecom.default ?? telecom)(config, {
    supportsVideo,
    includesCallsInRecents,
    incomingCallTimeout,
    outgoingCallTimeout,
    fulfillAnswerCallTimeout,
    microphonePermission: false,
    cameraPermission: false,
    androidEventReceiver,
  })
}

module.exports = createRunOncePlugin(withTelcom, name, version)
