package com.brewdadlabs.stinkdoku;

import android.app.Activity;
import android.content.Context;

/**
 * What the plugin needs from Google Play Games. The Play build implements it with the real SDK and the GitHub build
 * with a stub (see PlayGamesBridges in each flavor's source set), so this main source set never imports a Google class.
 */
interface PlayGamesBridge {

    /** Receives the outcome of a sign-in; {@code reason} is set when {@code signedIn} is false. */
    interface Result {
        void done(boolean signedIn, String reason, String playerId, String displayName);
    }

    /** @return true only when this build has Play Games and a project id is configured. */
    boolean configured(Context context);

    /** Signs in (the player chose it from Settings); never throws. */
    void signIn(Activity activity, Result result);
}
