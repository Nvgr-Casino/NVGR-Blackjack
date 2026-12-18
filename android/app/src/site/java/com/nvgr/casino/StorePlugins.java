package com.nvgr.casino;

import com.getcapacitor.BridgeActivity;

// The website's build (the APK downloaded from nvgrcasino.com): nothing
// updates it on its own, so it carries its own updater.
final class StorePlugins {
    private StorePlugins() {}

    static void register(BridgeActivity activity) {
        activity.registerPlugin(ApkUpdaterPlugin.class);
    }
}
