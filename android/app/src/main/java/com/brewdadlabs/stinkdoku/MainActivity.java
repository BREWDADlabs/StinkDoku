package com.brewdadlabs.stinkdoku;

import android.content.pm.ActivityInfo;
import android.os.Bundle;

import androidx.activity.EdgeToEdge;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // App-local plugin. Registered before the bridge is built so the web layer can
        // reach window.Capacitor.Plugins.GameServices. It is a stub that reports
        // "not_configured" until a Play Games project exists, so the build and every
        // gameplay path work without any Play Console setup.
        registerPlugin(GameServicesPlugin.class);
        super.onCreate(savedInstanceState);
        // Phones stay in portrait, as on iPhone (the game has no short-landscape layout). Tablets and foldables, where the
        // shortest side is 600 dp or more, keep every orientation.
        if (getResources().getConfiguration().smallestScreenWidthDp < 600) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT);
        }
        // Draw edge-to-edge so the web view reaches under the status bar and the gesture
        // bar, and Capacitor's SystemBars plugin reports correct safe-area insets.
        // Called *after* super.onCreate() so Capacitor's NoActionBar theme (set there)
        // is already applied: calling it earlier builds the decor with the launch
        // theme and leaves a stray 56dp action-bar band over the web view.
        EdgeToEdge.enable(this);
    }
}

