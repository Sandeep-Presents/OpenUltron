package com.openultron.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Tiny HTTP server so a PC (or Ultron itself) can send commands to this phone.
 *   GET  /status
 *   GET  /screen
 *   GET  /command?q=WhatsApp%20खोलो
 *   POST /command   (body = the command text)
 * Every request must carry the token: header X-Token or ?token=
 */
public final class LocalControlServer {

    public static final int PORT = 8765;

    private static volatile ServerSocket server;
    private static volatile boolean running = false;

    private LocalControlServer() {
    }

    public static String getToken(Context ctx) {
        SharedPreferences p = ctx.getApplicationContext().getSharedPreferences("ultron", Context.MODE_PRIVATE);
        String t = p.getString("token", null);
        if (t == null) {
            byte[] b = new byte[8];
            new SecureRandom().nextBytes(b);
            StringBuilder sb = new StringBuilder();
            for (byte x : b) {
                sb.append(String.format("%02x", x));
            }
            t = sb.toString();
            p.edit().putString("token", t).apply();
        }
        return t;
    }

    public static synchronized void start(Context ctx) {
        if (running) {
            return;
        }
        final Context app = ctx.getApplicationContext();
        running = true;
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    ServerSocket ss = new ServerSocket();
                    ss.setReuseAddress(true);
                    ss.bind(new InetSocketAddress(PORT));
                    server = ss;
                    while (running) {
                        final Socket s = ss.accept();
                        new Thread(new Runnable() {
                            @Override
                            public void run() {
                                handle(app, s);
                            }
                        }).start();
                    }
                } catch (Exception e) {
                    running = false;
                }
            }
        }, "ultron-server").start();
    }

    public static synchronized void stop() {
        running = false;
        try {
            if (server != null) {
                server.close();
            }
        } catch (Exception ignored) {
        }
        server = null;
    }

    private static String readLine(InputStream in) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        int ch;
        while ((ch = in.read()) != -1) {
            if (ch == '\n') {
                break;
            }
            if (ch != '\r') {
                bo.write(ch);
            }
        }
        if (ch == -1 && bo.size() == 0) {
            return null;
        }
        return new String(bo.toByteArray(), StandardCharsets.ISO_8859_1);
    }

    private static void handle(Context ctx, Socket s) {
        try {
            s.setSoTimeout(8000);
            InputStream in = s.getInputStream();
            String first = readLine(in);
            if (first == null) {
                s.close();
                return;
            }
            String[] parts = first.split(" ");
            String method = parts[0];
            String target = parts.length > 1 ? parts[1] : "/";
            int len = 0;
            String token = null;
            String h;
            while ((h = readLine(in)) != null && !h.isEmpty()) {
                String low = h.toLowerCase();
                if (low.startsWith("content-length:")) {
                    len = Integer.parseInt(h.substring(15).trim());
                } else if (low.startsWith("x-token:")) {
                    token = h.substring(8).trim();
                }
            }
            String body = "";
            if (len > 0 && len < 100000) {
                byte[] buf = new byte[len];
                int off = 0;
                while (off < len) {
                    int r = in.read(buf, off, len - off);
                    if (r < 0) {
                        break;
                    }
                    off += r;
                }
                body = new String(buf, 0, off, StandardCharsets.UTF_8);
            }

            Uri u = Uri.parse("http://phone" + target);
            String path = u.getPath() == null ? "/" : u.getPath();
            if (token == null) {
                token = u.getQueryParameter("token");
            }

            int code = 200;
            String out;
            if (token == null || !token.equals(getToken(ctx))) {
                code = 401;
                out = "wrong or missing token";
            } else if (path.equals("/status")) {
                out = UltronAccessibilityService.instance != null
                        ? "ok: phone control is ON" : "accessibility is OFF";
            } else if (path.equals("/screen")) {
                UltronAccessibilityService svc = UltronAccessibilityService.instance;
                out = svc == null ? "accessibility is OFF" : svc.readScreen();
            } else if (path.equals("/command")) {
                String cmd = u.getQueryParameter("q");
                if ((cmd == null || cmd.isEmpty()) && method.equals("POST")) {
                    cmd = body.trim();
                    if (cmd.startsWith("{")) {
                        Matcher m = Pattern.compile("\"command\"\\s*:\\s*\"([^\"]*)\"").matcher(cmd);
                        cmd = m.find() ? m.group(1) : cmd;
                    }
                }
                out = (cmd == null || cmd.isEmpty()) ? "empty command" : CommandEngine.run(ctx, cmd);
            } else {
                code = 404;
                out = "not found";
            }

            byte[] data = out.getBytes(StandardCharsets.UTF_8);
            String head = "HTTP/1.1 " + code + (code == 200 ? " OK" : " ERR") + "\r\n"
                    + "Content-Type: text/plain; charset=utf-8\r\n"
                    + "Content-Length: " + data.length + "\r\n"
                    + "Connection: close\r\n\r\n";
            OutputStream os = s.getOutputStream();
            os.write(head.getBytes(StandardCharsets.ISO_8859_1));
            os.write(data);
            os.flush();
            s.close();
        } catch (Exception e) {
            try {
                s.close();
            } catch (Exception ignored) {
            }
        }
    }
}
