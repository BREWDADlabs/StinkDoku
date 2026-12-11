package com.brewdadlabs.stinkdoku;

import android.app.Activity;
import android.content.Context;

import com.google.android.gms.games.PlayGames;
import com.google.android.gms.games.PlayGamesSdk;

/** The Play build: real Play Games sign-in, used only when a numeric project id was supplied at build time. */
final class PlayGamesBridges {
    private PlayGamesBridges() {}

    private static boolean started = false;

    static PlayGamesBridge get() {
        return new PlayGamesBridge() {
            @Override
            public boolean configured(Context context) {
                return context.getString(R.string.play_games_project_id).matches("\\d{6,}");
            }

            @Override
            public void signIn(Activity activity, Result result) {
                if (activity == null || !configured(activity)) {
                    result.done(false, "not_configured", null, null);
                    return;
                }
                try {
                    if (!started) {
                        PlayGamesSdk.initialize(activity.getApplicationContext());
                        started = true;
                    }
                    PlayGames.getGamesSignInClient(activity).signIn().addOnCompleteListener(signIn -> {
                        if (!signIn.isSuccessful() || signIn.getResult() == null || !signIn.getResult().isAuthenticated()) {
                            result.done(false, "not_signed_in", null, null);
                            return;
                        }
                        PlayGames.getPlayersClient(activity).getCurrentPlayer().addOnCompleteListener(player -> {
                            if (!player.isSuccessful() || player.getResult() == null) {
                                result.done(false, "no_player", null, null);
                                return;
                            }
                            result.done(true, null, player.getResult().getPlayerId(), player.getResult().getDisplayName());
                        });
                    });
                } catch (RuntimeException e) {
                    result.done(false, "error", null, null);
                }
            }
        };
    }
}
