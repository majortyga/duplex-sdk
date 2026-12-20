import { type ConfigPlugin } from "expo/config-plugins";
import type { ExpoCallKitTelecomPluginProps } from "./withExpoCallKitTelecom";
/**
 * Converts a {@link AndroidNotificationStrings} key to the string resource
 * name the library declares, e.g. `incomingVideoCall` →
 * `expo_callkit_telecom_incoming_video_call`.
 */
export declare function toNotificationStringResourceName(key: string): string;
/**
 * Converts a BCP 47 locale tag to an Android resource directory qualifier:
 * `es` → `values-es`, `pt-BR` → `values-b+pt+BR`. The `b+` form handles
 * scripts and regions alike and is supported on every API level this module
 * targets.
 */
export declare function toAndroidValuesDirectory(locale: string): string;
export declare const withExpoCallKitTelecomAndroid: ConfigPlugin<ExpoCallKitTelecomPluginProps>;
