package com.brewdadlabs.stinkdoku;

import android.app.ActivityManager;
import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Optional Google Play Games sign-in. The player starts it from Settings; nothing asks on first run and the game is
 * unchanged without it. The real SDK lives only in the Play build (see PlayGamesBridges in src/play); the GitHub build
 * and any Play build without a project id report {@code available:false / reason:"not_configured"}.
 */
@CapacitorPlugin(name = "GameServices")
public class GameServicesPlugin extends Plugin {

    private static final String PLATFORM = "android";
    private static final String NOT_CONFIGURED = "not_configured";
    private final PlayGamesBridge games = PlayGamesBridges.get();

    /** @return the device's memory in bytes, so Home can choose how much animation to load. */
    @PluginMethod
    public void deviceMemory(PluginCall call) {
        ActivityManager.MemoryInfo info = new ActivityManager.MemoryInfo();
        ActivityManager manager = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
        JSObject result = new JSObject();
        if (manager != null) {
            manager.getMemoryInfo(info);
            result.put("bytes", (double) info.totalMem);
        }
        call.resolve(result);
    }

    /**
     * The copy of the save that Android backs up (see res/xml/backup_rules.xml). Capacitor's own Preferences file holds
     * the server credential and is kept out of backups, so the game keeps this second file, without the credential.
     */
    private static final String SAVE_COPY_FILE = "StinkDokuBackup";
    private static final String SAVE_COPY_KEY = "save";

    private SharedPreferences saveCopy() {
        return getContext().getSharedPreferences(SAVE_COPY_FILE, Context.MODE_PRIVATE);
    }

    /** Stores the copy of the save ({@code data}: the text the game made, never the credential). */
    @PluginMethod
    public void backupSave(PluginCall call) {
        String data = call.getString("data");
        if (data == null) {
            call.reject("data is required");
            return;
        }
        saveCopy().edit().putString(SAVE_COPY_KEY, data).apply();
        call.resolve();
    }

    /** @return {@code { data }}: the stored copy of the save, or no {@code data} when there is none. */
    @PluginMethod
    public void restoreSave(PluginCall call) {
        JSObject result = new JSObject();
        String data = saveCopy().getString(SAVE_COPY_KEY, null);
        if (data != null) result.put("data", data);
        call.resolve(result);
    }

    /** @return whether Play Games sign-in can be used on this build. */
    @PluginMethod
    public void isAvailable(PluginCall call) {
        boolean ready = games.configured(getContext());
        JSObject result = new JSObject();
        result.put("available", ready);
        result.put("platform", PLATFORM);
        if (!ready) result.put("reason", NOT_CONFIGURED);
        call.resolve(result);
    }

    /** @return the signed-in player, or a graceful "not available" result. */
    @PluginMethod
    public void signIn(PluginCall call) {
        games.signIn(getActivity(), (signedIn, reason, playerId, displayName) -> {
            JSObject result = new JSObject();
            result.put("signedIn", signedIn);
            if (reason != null) result.put("reason", reason);
            if (playerId != null) result.put("playerId", playerId);
            if (displayName != null) result.put("displayName", displayName);
            call.resolve(result);
        });
    }

    /** Play Games sign-in is managed by the Play Games app, so this is a no-op. */
    @PluginMethod
    public void signOut(PluginCall call) {
        JSObject result = new JSObject();
        result.put("signedOut", false);
        result.put("reason", "system_managed");
        call.resolve(result);
    }

    /** @return the player's Play Games friends; empty until the project is configured. */
    @PluginMethod
    public void getFriends(PluginCall call) {
        JSObject result = new JSObject();
        result.put("friends", new JSArray());
        call.resolve(result);
    }

    // ---- Leaderboards: Game Center boards are iOS-only (docs/GAME_CENTER_LEADERBOARDS.md). ----
    // These exist only so the JavaScript contract is identical on both platforms; they never
    // reject and never do anything. No Play Games work is attempted here.

    /** Game Center only; no silent session on Android. */
    @PluginMethod
    public void restoreSession(PluginCall call) {
        JSObject result = new JSObject();
        result.put("signedIn", false);
        result.put("reason", NOT_CONFIGURED);
        call.resolve(result);
    }

    /** No leaderboards on Android yet: resolves "unavailable" so the JS queue never builds up. */
    @PluginMethod
    public void submitScore(PluginCall call) {
        JSObject result = new JSObject();
        result.put("ok", false);
        result.put("reason", "unavailable");
        call.resolve(result);
    }

    /** No leaderboards on Android yet. */
    @PluginMethod
    public void showLeaderboards(PluginCall call) {
        JSObject result = new JSObject();
        result.put("ok", false);
        result.put("reason", "unavailable");
        call.resolve(result);
    }
}
