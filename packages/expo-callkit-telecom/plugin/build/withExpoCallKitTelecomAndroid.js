"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.withExpoCallKitTelecomAndroid = void 0;
exports.toNotificationStringResourceName = toNotificationStringResourceName;
exports.toAndroidValuesDirectory = toAndroidValuesDirectory;
const config_plugins_1 = require("expo/config-plugins");
const fs_1 = require("fs");
const path_1 = require("path");
const constants_1 = require("./constants");
const ERROR_MSG_PREFIX = "An error occurred while configuring Android calls. ";
// Drawable name the `notificationIconAndroid` file is copied to
const NOTIFICATION_ICON_RESOURCE = "expo_callkit_telecom_notification_icon";
const NOTIFICATION_ICON_EXTENSIONS = [".png", ".xml"];
// biome-ignore lint/suspicious/noExplicitAny: Expo config plugin manifest types are untyped
function setMetaDataValue(app, key, value) {
    const existing = app["meta-data"]?.find(
    // biome-ignore lint/suspicious/noExplicitAny: manifest meta-data items are untyped
    (item) => item.$["android:name"] === key);
    if (existing) {
        existing.$["android:value"] = value;
        return;
    }
    if (!app["meta-data"]) {
        app["meta-data"] = [];
    }
    app["meta-data"].push({
        $: {
            "android:name": key,
            "android:value": value,
        },
    });
}
/**
 * Sanitizes a filename for use as an Android raw resource name.
 *
 * Android raw resource names must be lowercase, alphanumeric + underscores,
 * and cannot start with a digit.
 */
function toAndroidRawResourceName(filename) {
    const withoutExtension = filename.replace(/\.[^.]+$/, "");
    const sanitized = withoutExtension.toLowerCase().replace(/[^a-z0-9_]/g, "_");
    return /^\d/.test(sanitized) ? `_${sanitized}` : sanitized;
}
/**
 * Configures call timeout values in AndroidManifest metadata.
 */
const withTimeouts = (config, { incomingCallTimeout, outgoingCallTimeout, fulfillAnswerCallTimeout }) => {
    return (0, config_plugins_1.withAndroidManifest)(config, (config) => {
        const app = config_plugins_1.AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
        setMetaDataValue(app, "ExpoCallKitTelecomIncomingCallTimeout", String(incomingCallTimeout ?? constants_1.DEFAULT_INCOMING_CALL_TIMEOUT));
        setMetaDataValue(app, "ExpoCallKitTelecomOutgoingCallTimeout", String(outgoingCallTimeout ?? constants_1.DEFAULT_OUTGOING_CALL_TIMEOUT));
        setMetaDataValue(app, "ExpoCallKitTelecomFulfillAnswerCallTimeout", String(fulfillAnswerCallTimeout ?? constants_1.DEFAULT_FULFILL_ANSWER_CALL_TIMEOUT));
        return config;
    });
};
/**
 * Copies sound files into the Android raw resources directory.
 */
const withSounds = (config, { sounds }) => {
    if (!sounds || sounds.length === 0) {
        return config;
    }
    return (0, config_plugins_1.withDangerousMod)(config, [
        "android",
        (config) => {
            const projectRoot = config.modRequest.projectRoot;
            const rawDir = (0, path_1.resolve)(projectRoot, "android", "app", "src", "main", "res", "raw");
            (0, fs_1.mkdirSync)(rawDir, { recursive: true });
            for (const soundPath of sounds) {
                const filename = (0, path_1.basename)(soundPath);
                const sourcePath = (0, path_1.resolve)(projectRoot, soundPath);
                if (!(0, fs_1.existsSync)(sourcePath)) {
                    throw new Error(`${ERROR_MSG_PREFIX}Sound file not found: ${sourcePath}`);
                }
                const resourceName = toAndroidRawResourceName(filename);
                const extension = filename.includes(".")
                    ? filename.substring(filename.lastIndexOf("."))
                    : "";
                const destinationPath = (0, path_1.resolve)(rawDir, `${resourceName}${extension}`);
                (0, fs_1.copyFileSync)(sourcePath, destinationPath);
            }
            return config;
        },
    ]);
};
/**
 * Configures the default dialtone for outgoing calls in AndroidManifest metadata.
 */
const withDefaultDialtone = (config, { sounds, defaultDialtone }) => {
    if (!defaultDialtone) {
        return config;
    }
    const soundFilenames = sounds?.map((s) => (0, path_1.basename)(s)) ?? [];
    if (soundFilenames.length === 0) {
        throw new Error(`${ERROR_MSG_PREFIX}"defaultDialtone" was specified but no ` +
            `sounds were provided.`);
    }
    if (!soundFilenames.includes(defaultDialtone)) {
        throw new Error(`${ERROR_MSG_PREFIX}"defaultDialtone" must be one of the provided ` +
            `sounds (${soundFilenames.join(", ")}).`);
    }
    return (0, config_plugins_1.withAndroidManifest)(config, (config) => {
        const app = config_plugins_1.AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
        setMetaDataValue(app, "ExpoCallKitTelecomDefaultDialtone", toAndroidRawResourceName(defaultDialtone));
        return config;
    });
};
/**
 * Configures the default ringtone for incoming calls in AndroidManifest metadata.
 *
 * Mirrors the iOS `withDefaultRingtone` plugin. The Kotlin side reads
 * `ExpoCallKitTelecomDefaultRingtone` from manifest metadata and sets it as the
 * notification channel sound.
 */
const withDefaultRingtone = (config, { sounds, defaultRingtone }) => {
    if (!defaultRingtone || defaultRingtone === "default") {
        return config;
    }
    const soundFilenames = sounds?.map((s) => (0, path_1.basename)(s)) ?? [];
    if (soundFilenames.length === 0) {
        throw new Error(`${ERROR_MSG_PREFIX}"defaultRingtone" was specified but no ` +
            `sounds were provided.`);
    }
    if (!soundFilenames.includes(defaultRingtone)) {
        throw new Error(`${ERROR_MSG_PREFIX}"defaultRingtone" must be one of the provided ` +
            `sounds (${soundFilenames.join(", ")}) or "default" for ` +
            `system ringtone.`);
    }
    return (0, config_plugins_1.withAndroidManifest)(config, (config) => {
        const app = config_plugins_1.AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
        setMetaDataValue(app, "ExpoCallKitTelecomDefaultRingtone", toAndroidRawResourceName(defaultRingtone));
        return config;
    });
};
/**
 * Copies the notification small icon into the app's drawables and points the
 * `ExpoCallKitTelecomNotificationIcon` manifest metadata at it.
 */
const withNotificationIcon = (config, { notificationIconAndroid }) => {
    if (!notificationIconAndroid) {
        return config;
    }
    const extension = (0, path_1.extname)(notificationIconAndroid).toLowerCase();
    if (!NOTIFICATION_ICON_EXTENSIONS.includes(extension)) {
        throw new Error(`${ERROR_MSG_PREFIX}"notificationIconAndroid" must be a .png or a ` +
            `vector drawable .xml, got: ${notificationIconAndroid}`);
    }
    config = (0, config_plugins_1.withDangerousMod)(config, [
        "android",
        (config) => {
            const sourcePath = (0, path_1.resolve)(config.modRequest.projectRoot, notificationIconAndroid);
            if (!(0, fs_1.existsSync)(sourcePath)) {
                throw new Error(`${ERROR_MSG_PREFIX}Notification icon file not found: ${sourcePath}`);
            }
            const drawableDir = (0, path_1.resolve)(config.modRequest.platformProjectRoot, "app", "src", "main", "res", "drawable");
            (0, fs_1.mkdirSync)(drawableDir, { recursive: true });
            // A leftover copy with the other extension (from an earlier prebuild)
            // would be a duplicate resource and fail the build.
            for (const ext of NOTIFICATION_ICON_EXTENSIONS) {
                (0, fs_1.rmSync)((0, path_1.resolve)(drawableDir, `${NOTIFICATION_ICON_RESOURCE}${ext}`), {
                    force: true,
                });
            }
            (0, fs_1.copyFileSync)(sourcePath, (0, path_1.resolve)(drawableDir, `${NOTIFICATION_ICON_RESOURCE}${extension}`));
            return config;
        },
    ]);
    return (0, config_plugins_1.withAndroidManifest)(config, (config) => {
        const app = config_plugins_1.AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
        config_plugins_1.AndroidConfig.Manifest.addMetaDataItemToMainApplication(app, "ExpoCallKitTelecomNotificationIcon", `@drawable/${NOTIFICATION_ICON_RESOURCE}`, "resource");
        return config;
    });
};
/**
 * Converts a {@link AndroidNotificationStrings} key to the string resource
 * name the library declares, e.g. `incomingVideoCall` →
 * `expo_callkit_telecom_incoming_video_call`.
 */
function toNotificationStringResourceName(key) {
    return `expo_callkit_telecom_${key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`;
}
/**
 * Converts a BCP 47 locale tag to an Android resource directory qualifier:
 * `es` → `values-es`, `pt-BR` → `values-b+pt+BR`. The `b+` form handles
 * scripts and regions alike and is supported on every API level this module
 * targets.
 */
function toAndroidValuesDirectory(locale) {
    if (!/^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8})*$/.test(locale)) {
        throw new Error(`${ERROR_MSG_PREFIX}"notificationStringsAndroid" locale "${locale}" ` +
            `is not a BCP 47 tag (e.g. "es", "pt-BR").`);
    }
    const subtags = locale.split("-");
    return subtags.length === 1
        ? `values-${locale.toLowerCase()}`
        : `values-b+${subtags.join("+")}`;
}
function toStringResourceItems(strings) {
    return Object.entries(strings)
        .filter((entry) => typeof entry[1] === "string")
        .map(([key, value]) => config_plugins_1.AndroidConfig.Resources.buildResourceItem({
        name: toNotificationStringResourceName(key),
        value,
    }));
}
/**
 * Writes `notificationStringsAndroid` overrides into the app's resources:
 * `default` into `values/strings.xml`, each locale into its own
 * `values-<qualifier>/strings.xml`. The app's resources win over the
 * library's at resource merge, and Android picks the locale at runtime.
 */
const withNotificationStrings = (config, { notificationStringsAndroid }) => {
    const { default: defaultStrings, ...localeStrings } = notificationStringsAndroid ?? {};
    const defaultItems = toStringResourceItems(defaultStrings ?? {});
    if (defaultItems.length > 0) {
        config = (0, config_plugins_1.withStringsXml)(config, (config) => {
            config.modResults = config_plugins_1.AndroidConfig.Strings.setStringItem(defaultItems, config.modResults);
            return config;
        });
    }
    const locales = Object.entries(localeStrings).map(([locale, strings]) => [toAndroidValuesDirectory(locale), toStringResourceItems(strings)]);
    if (locales.length === 0) {
        return config;
    }
    return (0, config_plugins_1.withDangerousMod)(config, [
        "android",
        async (config) => {
            const resDir = (0, path_1.resolve)(config.modRequest.platformProjectRoot, "app", "src", "main", "res");
            for (const [valuesDirectory, items] of locales) {
                const path = (0, path_1.resolve)(resDir, valuesDirectory, "strings.xml");
                const xml = await config_plugins_1.AndroidConfig.Resources.readResourcesXMLAsync({ path });
                await config_plugins_1.XML.writeXMLAsync({
                    path,
                    xml: config_plugins_1.AndroidConfig.Strings.setStringItem(items, xml),
                });
            }
            return config;
        },
    ]);
};
/**
 * Removes expo-notifications' ExpoFirebaseMessagingService from the manifest.
 *
 * Our ExpoCallKitTelecomMessagingService extends it and takes over as the sole
 * MESSAGING_EVENT handler, delegating non-call messages via super.
 * Having both services registered would cause undefined delivery behaviour.
 *
 * The service is declared in expo-notifications' library AndroidManifest.xml,
 * so we must use `tools:node="remove"` to tell the manifest merger to strip it.
 */
const withFirebaseMessagingService = (config) => {
    return (0, config_plugins_1.withAndroidManifest)(config, (config) => {
        const manifest = config.modResults.manifest;
        // Ensure the tools namespace is declared on the root <manifest> element.
        if (!manifest.$["xmlns:tools"]) {
            manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";
        }
        const app = config_plugins_1.AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
        if (!app.service) {
            app.service = [];
        }
        const notificationsService = "expo.modules.notifications.service.ExpoFirebaseMessagingService";
        // Remove any existing entry first (idempotent across repeated prebuilds).
        app.service = app.service.filter((service) => service.$?.["android:name"] !== notificationsService);
        // Add a tools:node="remove" marker so the manifest merger strips the
        // library-declared service during the Gradle build.
        const removeEntry = {
            $: {
                "android:name": notificationsService,
                "tools:node": "remove",
            },
        };
        app.service.push(removeEntry);
        return config;
    });
};
/**
 * Registers a manifest BroadcastReceiver for the module's call-event broadcast.
 *
 * Fired when a call event can't reach a live JS observer (e.g. a killed-app
 * decline). The receiver entry uses {@link ANDROID_CALL_EVENT_ACTION}. The app
 * supplies the receiver class itself (the plugin does not generate it).
 */
const withEventReceiver = (config, { androidEventReceiver }) => {
    if (!androidEventReceiver) {
        return config;
    }
    return (0, config_plugins_1.withAndroidManifest)(config, (config) => {
        const app = config_plugins_1.AndroidConfig.Manifest.getMainApplicationOrThrow(config.modResults);
        // Remove any existing entry first (idempotent across repeated prebuilds).
        app.receiver = (app.receiver ?? []).filter((receiver) => receiver.$["android:name"] !== androidEventReceiver);
        app.receiver.push({
            $: {
                "android:name": androidEventReceiver,
                "android:exported": "false",
            },
            "intent-filter": [
                {
                    action: [{ $: { "android:name": constants_1.ANDROID_CALL_EVENT_ACTION } }],
                },
            ],
        });
        return config;
    });
};
const withExpoCallKitTelecomAndroid = (config, props) => {
    config = withTimeouts(config, props);
    config = withSounds(config, props);
    config = withDefaultRingtone(config, {
        sounds: props.sounds,
        defaultRingtone: props.defaultRingtoneAndroid,
    });
    config = withDefaultDialtone(config, props);
    config = withNotificationIcon(config, props);
    config = withNotificationStrings(config, props);
    config = withFirebaseMessagingService(config, props);
    config = withEventReceiver(config, props);
    return config;
};
exports.withExpoCallKitTelecomAndroid = withExpoCallKitTelecomAndroid;
