package com.openultron.app;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Bundle;
import android.provider.Settings;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.view.Gravity;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Simple control screen: type or speak a command and Ultron runs it on this phone.
 * Works with no internet and no API key.
 */
public class PhoneControlActivity extends Activity {

    private TextView status;
    private TextView info;
    private TextView log;
    private EditText input;
    private ScrollView scroll;
    private SpeechRecognizer recognizer;
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private final ExecutorService pool = Executors.newSingleThreadExecutor();

    private int dp(int v) {
        return (int) (v * getResources().getDisplayMetrics().density + 0.5f);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#0B0B10"));
        root.setPadding(dp(16), dp(36), dp(16), dp(16));

        TextView title = new TextView(this);
        title.setText("ULTRON  phone control");
        title.setTextColor(Color.parseColor("#00E5FF"));
        title.setTextSize(22);
        root.addView(title);

        status = new TextView(this);
        status.setTextColor(Color.WHITE);
        status.setTextSize(15);
        status.setPadding(0, dp(8), 0, dp(4));
        root.addView(status);

        Button access = new Button(this);
        access.setAllCaps(false);
        access.setText("Accessibility चालू करें");
        access.setOnClickListener(v -> startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));
        root.addView(access);

        info = new TextView(this);
        info.setTextColor(Color.parseColor("#9AA0A6"));
        info.setTextSize(12);
        info.setPadding(0, dp(4), 0, dp(8));
        root.addView(info);

        input = new EditText(this);
        input.setHint("कमांड लिखें, जैसे: WhatsApp खोलो");
        input.setHintTextColor(Color.parseColor("#6B7280"));
        input.setTextColor(Color.WHITE);
        input.setSingleLine(true);
        root.addView(input);

        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        Button send = new Button(this);
        send.setAllCaps(false);
        send.setText("चलाओ");
        send.setOnClickListener(v -> {
            String cmd = input.getText().toString().trim();
            input.setText("");
            if (!cmd.isEmpty()) {
                execute(cmd);
            }
        });
        Button mic = new Button(this);
        mic.setAllCaps(false);
        mic.setText("बोलो");
        mic.setOnClickListener(v -> listen());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
        row.addView(send, lp);
        row.addView(mic, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        root.addView(row);

        scroll = new ScrollView(this);
        log = new TextView(this);
        log.setTextColor(Color.parseColor("#E5E7EB"));
        log.setTextSize(14);
        log.setPadding(0, dp(8), 0, dp(8));
        scroll.addView(log);
        root.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        Button hud = new Button(this);
        hud.setAllCaps(false);
        hud.setText("Ultron HUD खोलें");
        hud.setOnClickListener(v -> startActivity(new Intent(this, MainActivity.class)));
        root.addView(hud);

        setContentView(root);

        tts = new TextToSpeech(this, st -> {
            if (st == TextToSpeech.SUCCESS) {
                tts.setLanguage(new Locale("hi", "IN"));
                ttsReady = true;
            }
        });

        requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO, Manifest.permission.CALL_PHONE}, 1);
        append("नमस्ते! कमांड लिखें या 'बोलो' दबाएँ। 'मदद' लिखकर देखें मैं क्या-क्या कर सकता हूँ।");
    }

    @Override
    protected void onResume() {
        super.onResume();
        boolean on = UltronAccessibilityService.instance != null;
        status.setText(on ? "Accessibility: चालू ✓" : "Accessibility: बंद ✗  (नीचे का बटन दबाकर Ultron को चालू करें)");
        if (on) {
            info.setText("PC से कंट्रोल:  http://" + localIp() + ":" + LocalControlServer.PORT
                    + "/command?q=...   token: " + LocalControlServer.getToken(this));
        } else {
            info.setText("Accessibility चालू होने पर PC से कंट्रोल का पता यहाँ दिखेगा।");
        }
    }

    private String localIp() {
        try {
            for (NetworkInterface ni : Collections.list(NetworkInterface.getNetworkInterfaces())) {
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (!a.isLoopbackAddress() && a instanceof Inet4Address && a.isSiteLocalAddress()) {
                        return a.getHostAddress();
                    }
                }
            }
        } catch (Exception ignored) {
        }
        return "phone-ip";
    }

    private void append(String s) {
        log.append(s + "\n\n");
        scroll.post(() -> scroll.fullScroll(ScrollView.FOCUS_DOWN));
    }

    private void execute(final String cmd) {
        append("▶ " + cmd);
        pool.execute(() -> {
            final String r = CommandEngine.run(PhoneControlActivity.this, cmd);
            runOnUiThread(() -> {
                append("◀ " + r);
                speak(r);
            });
        });
    }

    private void speak(String s) {
        if (ttsReady && s != null) {
            String t = s.length() > 200 ? s.substring(0, 200) : s;
            tts.speak(t, TextToSpeech.QUEUE_FLUSH, null, "ultron");
        }
    }

    private void listen() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, 2);
            append("माइक की अनुमति दें, फिर दोबारा 'बोलो' दबाएँ।");
            return;
        }
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            append("इस फ़ोन में आवाज़ पहचान उपलब्ध नहीं है। लिखकर कमांड दें।");
            return;
        }
        if (recognizer == null) {
            recognizer = SpeechRecognizer.createSpeechRecognizer(this);
            recognizer.setRecognitionListener(new Listener());
        }
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "hi-IN");
        i.putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false);
        recognizer.startListening(i);
        append("सुन रहा हूँ...");
    }

    private class Listener implements RecognitionListener {
        @Override
        public void onReadyForSpeech(Bundle params) {
        }

        @Override
        public void onBeginningOfSpeech() {
        }

        @Override
        public void onRmsChanged(float rmsdB) {
        }

        @Override
        public void onBufferReceived(byte[] buffer) {
        }

        @Override
        public void onEndOfSpeech() {
        }

        @Override
        public void onError(int error) {
            append("आवाज़ समझ नहीं आई (कोड " + error + ")। दोबारा 'बोलो' दबाएँ।");
        }

        @Override
        public void onResults(Bundle results) {
            ArrayList<String> list = results.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION);
            if (list != null && !list.isEmpty()) {
                execute(list.get(0));
            }
        }

        @Override
        public void onPartialResults(Bundle partialResults) {
        }

        @Override
        public void onEvent(int eventType, Bundle params) {
        }
    }

    @Override
    protected void onDestroy() {
        if (recognizer != null) {
            recognizer.destroy();
        }
        if (tts != null) {
            tts.shutdown();
        }
        pool.shutdown();
        super.onDestroy();
    }
}
