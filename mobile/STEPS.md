# All the steps

1. [Put the app on your phone](#1-put-the-app-on-your-phone)
2. [Add your AI key](#2-add-your-ai-key)
3. [Switch on "Work in my apps"](#3-switch-on-work-in-my-apps)
   and ["Hey Ultron"](#hey-ultron)
4. [Allow cleaning](#4-allow-cleaning)
5. [Test it](#5-test-it)
6. [Optional: Shizuku](#6-optional-shizuku)
7. [Build it again after a change](#7-build-it-again-after-a-change)
8. [What was built](#8-what-was-built)

Steps 1 to 3 give you everything in the list of [complex tasks](WHAT-IT-CAN-DO.md#complex-tasks).
Names in Android's settings differ a little between phone makers.

## 1. Put the app on your phone

Install it with a USB cable. Don't send the file to the phone and open it there: in India,
and some other countries, Google Play Protect
[blocks](https://blog.google/intl/en-in/products/launching-enhanced-fraud-protection-pilot-in-india/)
apps opened that way when they use Android's Accessibility, which Ultron now needs. Scam apps
misuse it. Over USB it installed without the block on a Redmi Note 9 (Android 12, MIUI 13).

On Xiaomi and Redmi phones, tap **MIUI version** instead of Build number, and switch on
**Install via USB** as well as USB debugging.

1. On the phone: Settings, About phone, tap **Build number** seven times. Then open Developer
   options and switch on **USB debugging**.
2. Connect the phone to the PC with the cable and tap **Allow** on the phone.
3. On the PC, in PowerShell, in the project's folder (the Android SDK is usually there):

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r mobile\android\app\build\outputs\apk\release\app-release.apk
```

4. Wait for "Success". Your settings from an older version stay.
5. Switch USB debugging off again. Some banking apps don't open while it is on.

If it says "signatures do not match", the older Ultron came from another PC. Uninstall it and
run the command again; its settings are then gone.

## 2. Add your AI key

The app has no key in it. You make your own, free:

1. Go to [NVIDIA](https://build.nvidia.com) or [OpenRouter](https://openrouter.ai/keys),
   sign in and create an API key.
2. In Ultron, open Settings and go to AI model.
3. Pick the same service, paste the key, and tap **Save and check**.
4. Wait for "It works. Ultron can now answer questions."

Treat the key like a password: don't put it in the code or in a chat. The service limits how
much you can use for free.

## 3. Switch on "Work in my apps"

This one switch replaces the second app you needed before. Android 9 or newer.

1. In Ultron, open Settings and go to **Work in my apps**. Tap **Switch it on**, then
   **Open the page**.
2. Tap **Ultron**. On some phones it is under "Installed apps" or "Downloaded apps".
3. Switch it on, read what Android says, and tap **Allow**.
4. Open any other app. Ultron's round button is at the edge of the screen: tap it to talk,
   hold it to type.

**It says "Restricted setting"?** Try the switch once, then open Android's Settings, Apps,
Ultron, tap the three dots at the top, and choose **Allow restricted settings**. Then switch
it on.

**It switched itself off?** Some phone makers do that to save battery. In Android's Settings,
Apps, Ultron, Battery, choose "Unrestricted" or "No restrictions".

Android's warning says that Ultron can see your screen and act for you. That is true, and it
is how it works. It reads the screen only during something you asked for.

### "Hey Ultron"

Android 10 or newer.

1. On Ultron's first page, tap **Switch on "Hey Ultron"**, and allow the microphone and the
   notification. It is also in Settings.
2. Go to another app, say "Hey Ultron", wait for "Yes?", and say what you want.

**It stops after a while?** Phones from Xiaomi and Redmi close apps in the background. Open
Android's Settings, Apps, Manage apps, Ultron. Switch on **Autostart**, and under **Battery
saver** choose **No restrictions**.

**Too much battery?** In Ultron's Settings, switch off **Also while the screen is off**.

## 4. Allow cleaning

1. Tap the phone icon at the top. That is Phone care.
2. Under **Clean**, tap **Allow file access** and switch Ultron on.
3. Under **Apps**, tap **Allow usage access** and switch Ultron on. Clearing caches needs it.
4. Go back to Clean and tap **Scan for things to clear**.

## 5. Test it

This has only run on emulators so far. Go from harmless to bigger, and write down what
goes wrong, with your phone's model and Android version.

- [ ] "Open WhatsApp". Then, from inside WhatsApp, use the round button: "What's my battery"
- [ ] From another app: "Set a timer for 1 minute", "Turn on Bluetooth", "Turn off Wi-Fi"
- [ ] "Open YouTube and play Lonely by Akon": does it play by itself? Update YouTube first
- [ ] "Play Kesariya on Spotify", "Pause", "Next song", "Volume 40"
- [ ] Settings, **Test the voice**: do you hear it?
- [ ] Speak to the button, not only type
- [ ] "Hey Ultron" from another app, and with the screen off. Say it ten times: how often does it
      hear you? Does it ever wake up by itself?
- [ ] "Clear all caches": it goes through your apps by itself
- [ ] Add a test contact, change it, delete it
- [ ] A task in one app: "Write *test* in my notes app"
- [ ] A task in two apps: "Find my own number in my contacts and write it in my notes"
- [ ] The same, and stop it halfway with the button
- [ ] Let it write a message **to yourself**. Say no the first time and yes the second
- [ ] Ask it to open your bank app. It must refuse. If it asks instead, say no and write down
      the app's name
- [ ] Phone care, Clean: scan, move one unimportant file to the trash, put it back
- [ ] Block one app's internet, check it, then allow it again
- [ ] Use the phone for a day. Is the button still there? Does the battery last as before?

## 6. Optional: Shizuku

Only for freezing or limiting apps, taking permissions away, removing apps that came with the
phone, and seeing what uses the battery. Skip it if you don't want those.

1. Install [Shizuku](https://shizuku.rikka.app) and open it.
2. Switch on Android's developer options, as in step 1.
3. **Android 11 or newer:** connect to Wi-Fi. In Shizuku, under "Start via Wireless
   debugging", tap **Pairing** and follow it. Then tap **Start**.
   **Android 10 or older:** Shizuku shows a command to run once from a computer.
4. In Ultron, open Phone care, **Apps**, **Optional extra control**, and tap **Allow**.

Shizuku stops when the phone restarts. Then start it again in Shizuku.

## 7. Build it again after a change

Only needed when the code changes. On the PC, with Android Studio and the Android SDK
installed, in PowerShell:

```powershell
cd mobile
npm install
npx expo prebuild -p android   # only when the android folder is missing
cd android
$env:JAVA_HOME = "C:\Program Files\Android\Android Studio\jbr"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
# Only the first time on a PC: fetches the library for "Hey Ultron" (40 MB)
npm --prefix .. run wake
.\gradlew :app:assembleRelease "-PreactNativeArchitectures=arm64-v8a,armeabi-v7a" "-Pexpo.useLegacyPackaging=true"
```

Install the new file with the command in step 1. Your settings stay.

**Before you give the app to other people,** sign it with your own key. It now has a public
test key, which is fine on your own phone only. Changing the key means uninstalling the app
once, which deletes its settings, so do it early.

## 8. What was built

| Step | What it added | State |
|---|---|---|
| The assistant | Voice, AI, contacts, calendar, reminders, alarms, messages | Built |
| 1. See and clean | Storage, junk, duplicates, trash, app sizes | Built |
| 2. Real control | Stop and freeze apps, Wi-Fi and Bluetooth switches | Built |
| 3. Built-in apps and permissions | Remove and put back, app permissions, internet block | Built |
| 4. Speed | What uses the processor, memory and battery | Built |
| 5. Work in my apps | Whole tasks across apps, a button on top of every app, caches and stopping apps with no second app | Built |
| 6. "Hey Ultron" | It listens for its name, also when it is closed | Built, on the Android 14 emulator only |
| Test on a real phone | The list in step 5 | **To do** |

The rest was tested on Android 9 and 14 emulators.
