package com.brewdadlabs.stinkdoku;

import android.app.Activity;
import android.content.Context;

/** The GitHub build has no Google services, so Play Games is always "not_configured". */
final class PlayGamesBridges {
    private PlayGamesBridges() {}

    static PlayGamesBridge get() {
        return new PlayGamesBridge() {
            @Override
            public boolean configured(Context context) {
                return false;
            }

            @Override
            public void signIn(Activity activity, Result result) {
                result.done(false, "not_configured", null, null);
            }
        };
    }
}
