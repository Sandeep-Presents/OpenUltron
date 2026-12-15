package com.openultron.app;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.Intent;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.util.DisplayMetrics;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.List;

/**
 * Gives Ultron the ability to see and control the whole phone:
 * read the screen, tap, swipe, scroll, type, and press system buttons.
 */
public class UltronAccessibilityService extends AccessibilityService {

    public static volatile UltronAccessibilityService instance;

    @Override
    protected void onServiceConnected() {
        super.onServiceConnected();
        instance = this;
        LocalControlServer.start(this);
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
    }

    @Override
    public void onInterrupt() {
    }

    @Override
    public boolean onUnbind(Intent intent) {
        instance = null;
        LocalControlServer.stop();
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        instance = null;
        super.onDestroy();
    }

    // ---- system buttons ----

    public boolean back() {
        return performGlobalAction(GLOBAL_ACTION_BACK);
    }

    public boolean home() {
        return performGlobalAction(GLOBAL_ACTION_HOME);
    }

    public boolean recents() {
        return performGlobalAction(GLOBAL_ACTION_RECENTS);
    }

    public boolean notifications() {
        return performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS);
    }

    public boolean quickSettings() {
        return performGlobalAction(GLOBAL_ACTION_QUICK_SETTINGS);
    }

    public boolean lockScreen() {
        if (Build.VERSION.SDK_INT >= 28) {
            return performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN);
        }
        return false;
    }

    public boolean screenshot() {
        if (Build.VERSION.SDK_INT >= 28) {
            return performGlobalAction(GLOBAL_ACTION_TAKE_SCREENSHOT);
        }
        return false;
    }

    // ---- reading the screen ----

    public String readScreen() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return "";
        }
        StringBuilder sb = new StringBuilder();
        collect(root, sb, 0);
        return sb.toString().trim();
    }

    private void collect(AccessibilityNodeInfo n, StringBuilder sb, int depth) {
        if (n == null || sb.length() > 6000 || depth > 40) {
            return;
        }
        if (!n.isVisibleToUser()) {
            return;
        }
        CharSequence t = n.getText();
        CharSequence d = n.getContentDescription();
        if (t != null && t.length() > 0) {
            sb.append(t).append('\n');
        } else if (d != null && d.length() > 0) {
            sb.append(d).append('\n');
        }
        for (int i = 0; i < n.getChildCount(); i++) {
            collect(n.getChild(i), sb, depth + 1);
        }
    }

    // ---- tapping ----

    public boolean clickText(String text) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return false;
        }
        List<AccessibilityNodeInfo> found = root.findAccessibilityNodeInfosByText(text);
        if (found == null || found.isEmpty()) {
            return false;
        }
        for (AccessibilityNodeInfo n : found) {
            AccessibilityNodeInfo c = n;
            while (c != null && !c.isClickable()) {
                c = c.getParent();
            }
            if (c != null && c.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                return true;
            }
        }
        for (AccessibilityNodeInfo n : found) {
            Rect r = new Rect();
            n.getBoundsInScreen(r);
            if (!r.isEmpty() && tap(r.centerX(), r.centerY())) {
                return true;
            }
        }
        return false;
    }

    public boolean tap(float x, float y) {
        Path p = new Path();
        p.moveTo(x, y);
        GestureDescription.StrokeDescription s = new GestureDescription.StrokeDescription(p, 0, 80);
        GestureDescription g = new GestureDescription.Builder().addStroke(s).build();
        return dispatchGesture(g, null, null);
    }

    public boolean swipe(float x1, float y1, float x2, float y2, long durationMs) {
        Path p = new Path();
        p.moveTo(x1, y1);
        p.lineTo(x2, y2);
        GestureDescription.StrokeDescription s = new GestureDescription.StrokeDescription(p, 0, durationMs);
        GestureDescription g = new GestureDescription.Builder().addStroke(s).build();
        return dispatchGesture(g, null, null);
    }

    // ---- scrolling ----

    public boolean scroll(boolean down) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        AccessibilityNodeInfo s = root == null ? null : findScrollable(root, 0);
        if (s != null) {
            int action = down ? AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
                    : AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD;
            if (s.performAction(action)) {
                return true;
            }
        }
        DisplayMetrics m = getResources().getDisplayMetrics();
        float x = m.widthPixels / 2f;
        float low = m.heightPixels * 0.75f;
        float high = m.heightPixels * 0.25f;
        return down ? swipe(x, low, x, high, 350) : swipe(x, high, x, low, 350);
    }

    public boolean swipeSide(boolean left) {
        DisplayMetrics m = getResources().getDisplayMetrics();
        float y = m.heightPixels / 2f;
        float a = m.widthPixels * 0.8f;
        float b = m.widthPixels * 0.2f;
        return left ? swipe(a, y, b, y, 300) : swipe(b, y, a, y, 300);
    }

    private AccessibilityNodeInfo findScrollable(AccessibilityNodeInfo n, int depth) {
        if (n == null || depth > 30) {
            return null;
        }
        if (n.isScrollable()) {
            return n;
        }
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo r = findScrollable(n.getChild(i), depth + 1);
            if (r != null) {
                return r;
            }
        }
        return null;
    }

    // ---- typing ----

    public boolean typeText(String text) {
        AccessibilityNodeInfo f = focusedInput();
        if (f == null) {
            return false;
        }
        CharSequence cur = f.getText();
        String base = "";
        if (cur != null) {
            boolean hint = Build.VERSION.SDK_INT >= 26 && f.isShowingHintText();
            if (!hint) {
                base = cur.toString();
            }
        }
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, base + text);
        return f.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
    }

    public boolean pressEnter() {
        if (Build.VERSION.SDK_INT < 30) {
            return false;
        }
        AccessibilityNodeInfo f = focusedInput();
        if (f == null) {
            return false;
        }
        return f.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.getId());
    }

    private AccessibilityNodeInfo focusedInput() {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) {
            return null;
        }
        AccessibilityNodeInfo f = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (f != null && f.isEditable()) {
            return f;
        }
        return findEditable(root, 0);
    }

    private AccessibilityNodeInfo findEditable(AccessibilityNodeInfo n, int depth) {
        if (n == null || depth > 30) {
            return null;
        }
        if (n.isEditable() && n.isVisibleToUser()) {
            return n;
        }
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo r = findEditable(n.getChild(i), depth + 1);
            if (r != null) {
                return r;
            }
        }
        return null;
    }
}
