# Changelog

## 0.5.0

- New `audioBitrateKbps` option sets the microphone's Opus bitrate between 16 and 128 kbps. Use 16 or 24 for people on poor mobile networks; speech stays clear at both.
- `audio-saver` now sends 16 kbps (it was 12, which Opus encodes as narrowband), and `low` and `balanced` send 24. Redundant audio (RED) is now off on `audio-saver` and `low`, where it would have doubled a stream that is mostly packet headers.
- New `audioEconomy` option, on by default, and a matching `audioEconomy` call event. While the link is struggling the microphone drops to 16 kbps, and it returns to its normal bitrate after 15 seconds of good conditions. It acts before `audioFirst` suspends the camera. Pass `audioEconomy: false` to hold the bitrate fixed.
- `QualityProfileShape` has a new `redundantAudio` field, and `CallEvents` a new `audioEconomy` handler. This only matters if you build your own profile object or implement `CallEvents` in full.
- New exports: `MIN_AUDIO_KBPS`, `MAX_AUDIO_KBPS` and `clampAudioKbps`.

## 0.4.1

- Screen sharing is now capped by the call's quality profile instead of LiveKit's 1080p/30 at up to 2.5 Mbps default, which overloaded typical uplinks and made shares lag. A share also drops frames before sharpness, so text stays readable. `hd` keeps 1080p/15; `auto` and `high` use 720p/15. Shares on lower profiles are smaller than before.
- `QualityProfileShape` has a new `screenShare` field. This only matters if you build your own profile object.
