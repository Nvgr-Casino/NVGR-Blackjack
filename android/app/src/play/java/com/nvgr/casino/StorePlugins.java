package com.nvgr.casino;

import com.getcapacitor.BridgeActivity;

// The Google Play build: the Play Store keeps it up to date, and Play does
// not allow an app to download or install updates of its own, so this
// build has no updater and no permission to install packages.
final class StorePlugins {
    private StorePlugins() {}

    static void register(BridgeActivity activity) {}
}
