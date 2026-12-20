"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ANDROID_CALL_EVENT_ACTION = exports.DEFAULT_SUPPORTS_VIDEO = exports.DEFAULT_INCLUDES_CALLS_IN_RECENTS = exports.DEFAULT_FULFILL_ANSWER_CALL_TIMEOUT = exports.DEFAULT_OUTGOING_CALL_TIMEOUT = exports.DEFAULT_INCOMING_CALL_TIMEOUT = void 0;
// Default timeout values in seconds
exports.DEFAULT_INCOMING_CALL_TIMEOUT = 45;
exports.DEFAULT_OUTGOING_CALL_TIMEOUT = 60;
exports.DEFAULT_FULFILL_ANSWER_CALL_TIMEOUT = 30;
// Whether completed calls appear in the phone's call history (Recents)
exports.DEFAULT_INCLUDES_CALLS_IN_RECENTS = true;
// Whether the CallKit UI offers video (the video button on the call screen)
exports.DEFAULT_SUPPORTS_VIDEO = true;
/**
 * Action for the package-internal call-event broadcast (Android). The
 * `androidEventReceiver` plugin prop registers the manifest receiver for it.
 */
exports.ANDROID_CALL_EVENT_ACTION = "expo.modules.callkittelecom.ACTION_CALL_EVENT";
