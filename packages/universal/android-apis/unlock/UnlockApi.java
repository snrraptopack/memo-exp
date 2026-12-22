package dev.auwla.host;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.view.WindowManager;

import com.lynx.react.bridge.ReadableMap;

/**
 * The phone's own lock: the page's `unlock()` (`lynx/apis/unlock.ts`). Android asks for a fingerprint, a
 * face or the phone's PIN, whichever the person has set, and says only whether it was theirs.
 */
final class UnlockApi implements NativeApi {

    private final AppScreen screen;
    private final Activity activity;
    private final KeyguardManager lock;

    /** Takes the question away. Null while none is on the screen. */
    private CancellationSignal question;

    UnlockApi(AppScreen screen) {
        this.screen = screen;
        this.activity = screen.activity();
        this.lock = activity.getSystemService(KeyguardManager.class);
    }

    @Override
    public void call(String method, ReadableMap call, Answer answer) {
        switch (method) {
            case "can":
                // A phone with a fingerprint or a face always has a PIN too, so this covers them all.
                answer.give(lock.isDeviceSecure());
                break;
            case "ask":
                ask(call.getMap("value").getString("reason"), answer);
                break;
            case "hide":
                hideWhenAway(call.getMap("value").getBoolean("hide"));
                answer.give(null);
                break;
            default:
                answer.refuse("NotSupportedError", "there is no unlock." + method + ".");
        }
    }

    private void ask(String reason, Answer answer) {
        if (!lock.isDeviceSecure()) {
            answer.refuse("NotSupportedError", "this phone has no fingerprint, face or PIN set.");
        } else if (question != null) {
            answer.refuse("InvalidStateError", "the phone is already asking.");
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            askWithFinger(reason, answer);
        } else {
            askWithPin(reason, answer);
        }
    }

    /** Android's own sheet at the bottom of the screen, with the PIN as a way out. */
    @SuppressWarnings("deprecation")
    private void askWithFinger(String reason, Answer answer) {
        BiometricPrompt.Builder sheet = new BiometricPrompt.Builder(activity).setTitle(reason);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            sheet.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        } else {
            sheet.setDeviceCredentialAllowed(true);
        }

        question = new CancellationSignal();
        sheet.build().authenticate(question, activity.getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
            @Override
            public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                question = null;
                answer.give(true);
            }

            /**
             * The question is over without a yes: the person turned away, or tried too often. One wrong
             * finger is not the end (`onAuthenticationFailed`), and the sheet says so itself.
             */
            @Override
            public void onAuthenticationError(int code, CharSequence message) {
                question = null;
                answer.give(false);
            }
        });
    }

    /** Android 8.1 and 9 have no sheet that takes a PIN too, but a whole screen of the system's that does. */
    @SuppressWarnings("deprecation")
    private void askWithPin(String reason, Answer answer) {
        Intent intent = lock.createConfirmDeviceCredentialIntent(reason, null);
        if (intent == null || !screen.open(intent, (done, data) -> answer.give(done))) {
            answer.refuse("NotSupportedError", "this phone cannot ask for its PIN.");
        }
    }

    /** Keep the page out of the picture Android takes of an app as it is left. */
    private void hideWhenAway(boolean hide) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            activity.setRecentsScreenshotEnabled(!hide);
        } else if (hide) {
            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } else {
            activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
    }

    @Override
    public void close() {
        if (question != null) {
            question.cancel();
        }
    }
}
