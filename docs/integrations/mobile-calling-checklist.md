# Mobile calling: physical-device and store-review checklist

Nothing below has been run on real hardware by the author of this change. Tick
each item yourself and note the date, device, OS and build. Distinguish
**mocked** (stand-in provider, simulator) from **real** (physical phone, real
APNs/FCM) in your notes.

## Before any device test

- [ ] Local/staging Duplex has migration `0022_managed_calling_and_push.sql` applied.
- [ ] A Duplex key with `push:admin` created for setup; the runtime key has only `devices:write`, `calls:write`.
- [ ] iOS: APNs auth key (`.p8`) with Key ID and Team ID; Push Notifications capability on the App ID; **sandbox** for debug builds, **production** for TestFlight/App Store, never mixed.
- [ ] Android: Firebase project, app registered by package name, service-account JSON, `google-services.json` in the app.
- [ ] Credentials uploaded in the dashboard only; `/v1/push_credentials/{id}/validate` and `/v1/apps/{id}/validate` pass.
- [ ] Expo dev build or EAS build (not Expo Go).

## Real-device scenarios (each on iOS and Android)

- [ ] App foreground: incoming call rings, answer, two-way audio, hang up.
- [ ] App backgrounded: same.
- [ ] App force-quit / killed: ring still arrives; answer works (Android force-stop may block; record result).
- [ ] Locked screen: full-screen call UI (Android), CallKit UI (iOS).
- [ ] Decline; caller cancels before answer (Android stops ringing; iOS stops when app runs or on timeout).
- [ ] Two phones for one user: one answers, the other stops.
- [ ] Network switch Wi-Fi ↔ cellular mid-call; airplane-mode recovery.
- [ ] Bluetooth headset; speaker; mute.
- [ ] Microphone denied → clear message, no crash.
- [ ] Sign-out removes the device; the phone no longer rings.
- [ ] Invalid/expired token marks the device invalid and is not retried forever.
- [ ] Sandbox token sent to production APNs is rejected cleanly (and vice versa).

## Combined mode (your app + Frontdesk)

- [ ] One native call screen; a Frontdesk call is labelled as Frontdesk, a direct call as yours.
- [ ] Same Duplex user id mapped for the agent; both registrations succeed.
- [ ] Only one PushKit handler / FCM service / CallKit provider in the binary.

## Store review

- [ ] `PrivacyInfo.xcprivacy` present in the archive; Xcode Privacy Report matches the App Privacy label.
- [ ] TestFlight processing shows no ITMS-90683 (camera string) for audio-only builds.
- [ ] App Privacy label and Play Data safety form completed per `docs/privacy/`.
- [ ] Privacy policy URL live; in-app account deletion path exists.
- [ ] Play: foreground-service type and full-screen-intent declarations; pre-launch report clean.
- [ ] No secrets in the app binary (search the archive/APK for `.p8` and `service_account`).
