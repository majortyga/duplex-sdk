# Changelog

## 0.4.1

- Screen sharing is now capped by the call's quality profile instead of LiveKit's 1080p/30 at up to 2.5 Mbps default, which overloaded typical uplinks and made shares lag. A share also drops frames before sharpness, so text stays readable. `hd` keeps 1080p/15; `auto` and `high` use 720p/15. Shares on lower profiles are smaller than before.
- `QualityProfileShape` has a new `screenShare` field. This only matters if you build your own profile object.
