package com.openultron.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.BatteryManager;

import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Understands simple Hindi / Hinglish / English phone commands and runs them.
 * No internet and no API key is needed: it is a plain rule-based parser.
 */
public final class CommandEngine {

    private CommandEngine() {
    }

    private static final String NEED_ACCESS =
            "पहले Accessibility चालू करें (Ultron Phone ऐप का पहला बटन)।";

    private static final Map<String, String> ALIASES = new HashMap<>();

    private static void alias(String english, String... names) {
        ALIASES.put(english, english);
        for (String n : names) {
            ALIASES.put(n, english);
        }
    }

    static {
        alias("whatsapp", "व्हाट्सएप", "व्हाट्सऐप", "वॉट्सऐप", "व्हाट्सअप", "वाट्सएप", "व्हाट्स ऐप", "whats app", "watsapp");
        alias("youtube", "यूट्यूब", "यू ट्यूब", "यूटयूब");
        alias("chrome", "क्रोम", "ब्राउज़र", "ब्राउजर", "browser");
        alias("camera", "कैमरा", "कैमेरा");
        alias("settings", "सेटिंग", "सेटिंग्स", "सेटिंग्ज");
        alias("gallery", "गैलरी", "गैलेरी");
        alias("photos", "फोटो", "फ़ोटो", "फोटोज");
        alias("calculator", "कैलकुलेटर", "कैल्कुलेटर");
        alias("instagram", "इंस्टाग्राम", "इंस्टा", "insta");
        alias("facebook", "फेसबुक", "फ़ेसबुक");
        alias("maps", "मैप्स", "मैप", "नक्शा", "गूगल मैप");
        alias("phone", "फोन", "फ़ोन", "डायलर", "dialer");
        alias("messages", "मैसेज", "मैसेजेस", "एसएमएस", "sms");
        alias("gmail", "जीमेल");
        alias("telegram", "टेलीग्राम", "टेलिग्राम");
        alias("spotify", "स्पॉटिफाई", "स्पोटिफाई");
        alias("play store", "प्ले स्टोर", "प्लेस्टोर", "playstore");
        alias("clock", "घड़ी", "क्लॉक", "अलार्म", "alarm");
        alias("contacts", "कॉन्टैक्ट", "कॉन्टेक्ट", "कॉन्टैक्ट्स", "संपर्क");
        alias("files", "फाइल", "फाइल्स", "फ़ाइल");
        alias("drive", "ड्राइव");
        alias("snapchat", "स्नैपचैट");
        alias("x", "ट्विटर", "twitter");
    }

    private static final Set<String> STOP = new HashSet<>(Arrays.asList(
            "पर", "को", "करो", "कर", "दो", "दे", "दीजिए", "जी", "प्लीज", "please", "में", "ऐप", "एप", "app",
            "the", "a", "kar", "karo", "do", "pe", "par", "ko", "का", "की", "के", "एप्लीकेशन", "एप्प", "मेरा", "मेरे"));

    private static final Set<String> OPEN_WORDS = new HashSet<>(Arrays.asList(
            "खोलो", "खोल", "खोलिए", "चलाओ", "चालू", "ओपन", "open", "launch", "start", "kholo", "chalao", "शुरू"));

    private static final Set<String> CLICK_WORDS = new HashSet<>(Arrays.asList(
            "click", "tap", "press", "क्लिक", "दबाओ", "दबा", "dabao", "टैप", "on", "select", "चुनो"));

    private static final int FLAGS = Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE;
    private static final Pattern P_TYPE_PREFIX = Pattern.compile("^(type|टाइप|लिखो|likho)\\s+(.+)$", FLAGS);
    private static final Pattern P_TYPE_SUFFIX = Pattern.compile(
            "^(.+?)\\s+(लिखो|लिखिए|लिख दो|likho|likh do|type kar do|टाइप करो)$", FLAGS);
    private static final Pattern P_SEARCH_PREFIX = Pattern.compile(
            "^(search|सर्च|खोजो|ढूंढो|ढूँढो|khojo|dhundo)\\s+(.+)$", FLAGS);
    private static final Pattern P_SEARCH_SUFFIX = Pattern.compile(
            "^(.+?)\\s+(सर्च करो|search karo|search|सर्च|खोजो|ढूंढो|ढूँढो)$", FLAGS);
    private static final Pattern P_TAP_XY = Pattern.compile("tap\\s+(\\d+)\\s+(\\d+)", FLAGS);

    public static String run(Context ctx, String raw) {
        if (raw == null) {
            return "कुछ बोला नहीं गया।";
        }
        Context c = UltronAccessibilityService.instance != null
                ? UltronAccessibilityService.instance : ctx.getApplicationContext();
        UltronAccessibilityService svc = UltronAccessibilityService.instance;

        String text = raw.trim().replaceAll("[।?!.]+$", "").trim();
        String n = text.toLowerCase(Locale.ROOT).replaceAll("[।?!.,]", " ").replaceAll("\\s+", " ").trim();
        if (n.isEmpty()) {
            return "कुछ बोला नहीं गया।";
        }

        if (has(n, "help", "मदद", "क्या क्या कर सकते")) {
            return "मैं ये कर सकता हूँ: ऐप खोलो, वापस, होम, रीसेंट, नोटिफिकेशन, नीचे/ऊपर स्क्रॉल, "
                    + "X पर क्लिक करो, लिखो ..., एंटर, स्क्रीन पर क्या है, स्क्रीनशॉट, वॉल्यूम बढ़ाओ/घटाओ, "
                    + "टॉर्च चालू/बंद, कॉल 98..., सर्च ..., बैटरी, समय।";
        }

        // volume
        if (has(n, "volume", "वॉल्यूम", "वोल्यूम", "आवाज", "awaaz", "awaz")) {
            AudioManager am = (AudioManager) c.getSystemService(Context.AUDIO_SERVICE);
            int dir;
            String msg;
            if (has(n, "mute", "म्यूट", "बंद", "band")) {
                dir = AudioManager.ADJUST_MUTE;
                msg = "आवाज़ म्यूट कर दी।";
            } else if (has(n, "down", "कम", "घटा", "kam", "ghata")) {
                dir = AudioManager.ADJUST_LOWER;
                msg = "आवाज़ कम कर दी।";
            } else {
                dir = AudioManager.ADJUST_RAISE;
                msg = "आवाज़ बढ़ा दी।";
            }
            for (int i = 0; i < 2; i++) {
                am.adjustStreamVolume(AudioManager.STREAM_MUSIC, dir, i == 0 ? AudioManager.FLAG_SHOW_UI : 0);
            }
            return msg;
        }

        // torch
        if (has(n, "torch", "flashlight", "टॉर्च", "फ्लैशलाइट", "फ्लैश लाइट", "torch")) {
            boolean off = has(n, "off", "बंद", "band");
            return torch(c, !off) ? (off ? "टॉर्च बंद कर दी।" : "टॉर्च चालू कर दी।") : "टॉर्च नहीं चल पाई।";
        }

        // call
        if (has(n, "call", "कॉल", "फोन लगा", "फ़ोन लगा", "phone laga", "dial", "डायल")) {
            String digits = n.replaceAll("[^0-9+]", "");
            if (digits.length() >= 5) {
                Intent i = new Intent(Intent.ACTION_CALL, Uri.parse("tel:" + digits));
                if (c.checkSelfPermission(android.Manifest.permission.CALL_PHONE)
                        != PackageManager.PERMISSION_GRANTED) {
                    i = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + digits));
                }
                return start(c, i) ? "कॉल लगा रहा हूँ: " + digits : "कॉल नहीं लग पाई।";
            }
            return start(c, new Intent(Intent.ACTION_DIAL)) ? "डायलर खोल दिया।" : "डायलर नहीं खुला।";
        }

        // screenshot / lock
        if (has(n, "screenshot", "स्क्रीनशॉट", "स्क्रीन शॉट")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            return svc.screenshot() ? "स्क्रीनशॉट ले लिया।" : "स्क्रीनशॉट नहीं ले पाया।";
        }
        if (has(n, "lock screen", "phone lock", "फोन लॉक", "फ़ोन लॉक", "स्क्रीन लॉक", "लॉक कर")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            return svc.lockScreen() ? "फ़ोन लॉक कर दिया।" : "फ़ोन लॉक नहीं हो पाया।";
        }

        // system buttons
        if (has(n, "recent", "रीसेंट", "रिसेंट")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            return svc.recents() ? "रीसेंट ऐप्स खोल दिए।" : "रीसेंट नहीं खुले।";
        }
        if (has(n, "quick settings", "क्विक सेटिंग")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            return svc.quickSettings() ? "क्विक सेटिंग्स खोल दीं।" : "क्विक सेटिंग्स नहीं खुलीं।";
        }
        if (has(n, "notification", "नोटिफिकेशन", "नोटिफ़िकेशन", "notifications")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            return svc.notifications() ? "नोटिफिकेशन खोल दिए।" : "नोटिफिकेशन नहीं खुले।";
        }
        if (has(n, "home", "होम", "मुख्य स्क्रीन")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            return svc.home() ? "होम स्क्रीन पर आ गया।" : "होम नहीं हो पाया।";
        }
        if (has(n, "back", "वापस", "पीछे", "wapas", "peeche")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            return svc.back() ? "वापस चला गया।" : "वापस नहीं जा पाया।";
        }

        // swipe / scroll
        if (has(n, "swipe", "स्वाइप")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            if (has(n, "left", "बाएं", "बायें", "baen")) {
                return svc.swipeSide(true) ? "बाएँ स्वाइप किया।" : "स्वाइप नहीं हुआ।";
            }
            if (has(n, "right", "दाएं", "दायें", "daen")) {
                return svc.swipeSide(false) ? "दाएँ स्वाइप किया।" : "स्वाइप नहीं हुआ।";
            }
            boolean down = has(n, "down", "नीचे", "neeche");
            return svc.scroll(down) ? "स्वाइप किया।" : "स्वाइप नहीं हुआ।";
        }
        if (has(n, "scroll", "स्क्रॉल", "नीचे", "ऊपर", "neeche", "upar")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            boolean down = has(n, "down", "नीचे", "neeche");
            return svc.scroll(down) ? (down ? "नीचे स्क्रॉल किया।" : "ऊपर स्क्रॉल किया।") : "स्क्रॉल नहीं हुआ।";
        }

        // enter
        if (has(n, "enter", "एंटर")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            return svc.pressEnter() ? "एंटर दबा दिया।" : "एंटर नहीं दबा (यह Android 11 या ऊपर में चलता है)।";
        }

        // read screen
        if (has(n, "read screen", "screen read", "स्क्रीन पढ़", "स्क्रीन पर क्या", "screen par kya",
                "screen pe kya", "स्क्रीन पे क्या", "what's on screen", "whats on screen", "पढ़ो", "padho")) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            String s = svc.readScreen();
            return s.isEmpty() ? "स्क्रीन पर पढ़ने लायक कुछ नहीं मिला।" : s;
        }

        // type
        Matcher m = P_TYPE_PREFIX.matcher(text);
        String toType = null;
        if (m.find()) {
            toType = m.group(2);
        } else {
            m = P_TYPE_SUFFIX.matcher(text);
            if (m.find()) {
                toType = m.group(1);
            }
        }
        if (toType != null) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            return svc.typeText(toType) ? "लिख दिया: " + toType : "लिखने की जगह नहीं मिली। पहले टेक्स्ट बॉक्स पर टैप करें।";
        }

        // tap by coordinates
        m = P_TAP_XY.matcher(n);
        if (m.find()) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            float x = Float.parseFloat(m.group(1));
            float y = Float.parseFloat(m.group(2));
            return svc.tap(x, y) ? "टैप किया।" : "टैप नहीं हुआ।";
        }

        // click by text
        if (hasWord(n, CLICK_WORDS)) {
            if (svc == null) {
                return NEED_ACCESS;
            }
            String target = strip(n, CLICK_WORDS);
            if (target.isEmpty()) {
                return "किस चीज़ पर क्लिक करना है?";
            }
            return svc.clickText(target) ? "'" + target + "' पर क्लिक किया।" : "'" + target + "' स्क्रीन पर नहीं मिला।";
        }

        // web search
        m = P_SEARCH_PREFIX.matcher(text);
        String query = null;
        if (m.find()) {
            query = m.group(2);
        } else {
            m = P_SEARCH_SUFFIX.matcher(text);
            if (m.find()) {
                query = m.group(1);
            }
        }
        if (query != null) {
            Intent i = new Intent(Intent.ACTION_VIEW,
                    Uri.parse("https://www.google.com/search?q=" + Uri.encode(query)));
            return start(c, i) ? "सर्च कर रहा हूँ: " + query : "सर्च नहीं खुला।";
        }

        // battery / time
        if (has(n, "battery", "बैटरी")) {
            BatteryManager bm = (BatteryManager) c.getSystemService(Context.BATTERY_SERVICE);
            int pct = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY);
            return "बैटरी " + pct + " प्रतिशत है।";
        }
        if (has(n, "what time", "current time", "समय", "कितने बजे", "kitne baje", "टाइम क्या", "time kya")) {
            return "अभी समय है " + new SimpleDateFormat("hh:mm a", Locale.getDefault()).format(new Date());
        }

        // open app
        if (hasWord(n, OPEN_WORDS)) {
            Set<String> remove = new HashSet<>(OPEN_WORDS);
            remove.addAll(STOP);
            String name = strip(n, remove);
            if (name.isEmpty()) {
                return "कौन-सा ऐप खोलना है?";
            }
            return openApp(c, name);
        }

        // just an app name
        ResolveInfo only = findApp(c, strip(n, STOP));
        if (only != null) {
            return launch(c, only);
        }

        return "समझ नहीं आया: " + raw + "। 'मदद' बोलकर देखें कि मैं क्या कर सकता हूँ।";
    }

    // ---- helpers ----

    private static boolean has(String n, String... keys) {
        for (String k : keys) {
            if (n.contains(k)) {
                return true;
            }
        }
        return false;
    }

    private static boolean hasWord(String n, Set<String> words) {
        for (String t : n.split(" ")) {
            if (words.contains(t)) {
                return true;
            }
        }
        return false;
    }

    private static String strip(String n, Set<String> remove) {
        StringBuilder sb = new StringBuilder();
        for (String t : n.split(" ")) {
            if (t.isEmpty() || remove.contains(t)) {
                continue;
            }
            if (sb.length() > 0) {
                sb.append(' ');
            }
            sb.append(t);
        }
        return sb.toString();
    }

    private static boolean start(Context c, Intent i) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static boolean torch(Context c, boolean on) {
        try {
            CameraManager cm = (CameraManager) c.getSystemService(Context.CAMERA_SERVICE);
            for (String id : cm.getCameraIdList()) {
                Boolean flash = cm.getCameraCharacteristics(id).get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                if (flash != null && flash) {
                    cm.setTorchMode(id, on);
                    return true;
                }
            }
        } catch (Exception e) {
            return false;
        }
        return false;
    }

    private static String toEnglish(String name) {
        String bestKey = null;
        String value = name;
        for (Map.Entry<String, String> e : ALIASES.entrySet()) {
            if (name.contains(e.getKey()) && (bestKey == null || e.getKey().length() > bestKey.length())) {
                bestKey = e.getKey();
                value = e.getValue();
            }
        }
        return value;
    }

    private static ResolveInfo findApp(Context c, String name) {
        if (name == null || name.trim().isEmpty()) {
            return null;
        }
        String lower = name.toLowerCase(Locale.ROOT).trim();
        String key = toEnglish(lower);
        PackageManager pm = c.getPackageManager();
        Intent i = new Intent(Intent.ACTION_MAIN);
        i.addCategory(Intent.CATEGORY_LAUNCHER);
        List<ResolveInfo> list = pm.queryIntentActivities(i, 0);
        ResolveInfo best = null;
        int bestScore = 0;
        for (ResolveInfo r : list) {
            String label = r.loadLabel(pm).toString().toLowerCase(Locale.ROOT);
            String pkg = r.activityInfo.packageName.toLowerCase(Locale.ROOT);
            int score = 0;
            if (label.equals(key) || label.equals(lower)) {
                score = 4;
            } else if (label.startsWith(key) || label.startsWith(lower)) {
                score = 3;
            } else if (label.contains(key) || label.contains(lower)) {
                score = 2;
            } else if (key.length() >= 4 && pkg.contains(key.replace(" ", ""))) {
                score = 1;
            }
            if (score > bestScore) {
                bestScore = score;
                best = r;
            }
        }
        return best;
    }

    private static String openApp(Context c, String name) {
        ResolveInfo r = findApp(c, name);
        if (r == null) {
            return "'" + name + "' नाम का ऐप नहीं मिला।";
        }
        return launch(c, r);
    }

    private static String launch(Context c, ResolveInfo r) {
        PackageManager pm = c.getPackageManager();
        String label = r.loadLabel(pm).toString();
        Intent li = pm.getLaunchIntentForPackage(r.activityInfo.packageName);
        if (li == null) {
            return label + " नहीं खुल पाया।";
        }
        return start(c, li) ? label + " खोल दिया।" : label + " नहीं खुल पाया।";
    }
}
