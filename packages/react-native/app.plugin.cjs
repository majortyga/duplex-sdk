const { AndroidConfig, createRunOncePlugin, withInfoPlist } = require('expo/config-plugins')
const livekit = require('@livekit/react-native-expo-plugin/app.plugin.js')
const { name, version } = require('./package.json')

function withDuplex(config, options = {}) {
  const {
    enableVideo = true,
    enableBackgroundAudio = false,
    enableScreenShare = false,
    microphonePermission = 'Allow microphone access for calls.',
    cameraPermission = 'Allow camera access for video calls.',
    androidAudioType = 'communication',
  } = options

  for (const key of ['enableVideo', 'enableBackgroundAudio', 'enableScreenShare']) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') {
      throw new TypeError(`Duplex ${key} must be a boolean.`)
    }
  }
  for (const [key, value] of Object.entries({ microphonePermission, cameraPermission })) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new TypeError(`Duplex ${key} must be a nonempty string.`)
    }
  }
  if (androidAudioType !== 'communication' && androidAudioType !== 'media') {
    throw new TypeError('Duplex androidAudioType must be communication or media.')
  }

  config = (livekit.default ?? livekit)(config, {
    android: { audioType: androidAudioType, enableScreenShareService: enableScreenShare },
  })
  config = AndroidConfig.Permissions.withPermissions(config, [
    'android.permission.RECORD_AUDIO',
    'android.permission.MODIFY_AUDIO_SETTINGS',
    'android.permission.ACCESS_NETWORK_STATE',
    'android.permission.INTERNET',
    'android.permission.BLUETOOTH',
    'android.permission.BLUETOOTH_CONNECT',
    ...(enableVideo ? ['android.permission.CAMERA'] : []),
    ...(enableScreenShare
      ? [
          'android.permission.FOREGROUND_SERVICE',
          'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
        ]
      : []),
  ])
  return withInfoPlist(config, (next) => {
    next.modResults.NSMicrophoneUsageDescription ??= microphonePermission
    if (enableVideo) next.modResults.NSCameraUsageDescription ??= cameraPermission
    if (enableBackgroundAudio) {
      next.modResults.UIBackgroundModes = [
        ...new Set([...(next.modResults.UIBackgroundModes ?? []), 'audio']),
      ]
    }
    return next
  })
}

module.exports = createRunOncePlugin(withDuplex, name, version)
