# Ultron for your phone

An Android and iPhone app that runs on the phone alone. It needs no PC and has no
server of its own. Simple phone commands work at once; for questions and longer
requests you add an AI model.

In short: [what it can do](WHAT-IT-CAN-DO.md) and [all the steps](STEPS.md) to set it up.

## Add an AI model

1. Make a free key at [NVIDIA](https://build.nvidia.com) or
   [OpenRouter](https://openrouter.ai/keys). Any other service with an
   OpenAI-compatible address works too.
2. In the app, open Settings, AI model, pick the service, paste the key and tap
   Save and check.

The key stays on the phone, in its Keychain / Keystore. Free models have limits, which
the service sets.

## Get the app onto the phone

**To try it:** install Expo Go from your phone's app store, then on the PC:

```bash
cd mobile
npm install
npx expo start
```

Scan the QR code. Expo Go must support SDK 58. It has its own permissions, so
listening, alarms, brightness, Phone care and opening some apps need the real app.

**The real app (Android):** with the Android SDK installed (`ANDROID_HOME` set to its
folder, `JAVA_HOME` to Android Studio's `jbr`) and the phone plugged in with USB
debugging on:

```bash
npm run wake    # once: fetches the library that hears "Hey Ultron", 40 MB
npx expo run:android --variant release
```

It is signed with a test key, which is fine on your own phone. The app file is
`android/app/build/outputs/apk/release/app-release.apk`. Install it over USB
([how](STEPS.md#1-put-the-app-on-your-phone)): in some countries Play Protect blocks an app
that uses Accessibility when you open its file on the phone. That file has the parts for emulators too, 147 MB. For one of
40 MB that is only for phones, build it in `android/` with
`gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,armeabi-v7a -Pexpo.useLegacyPackaging=true`.

**iPhone:** `npx expo run:ios --configuration Release` on a Mac with Xcode. Expo's
EAS Build can build either one in the cloud, with an Expo account.

## What it can do

| | Android | iPhone |
|---|---|---|
| Contacts: find, add, change, delete | Yes | Yes |
| Calendar: see, add, change, delete | Yes | Yes |
| Reminders that pop up on the phone | Yes | Yes |
| Alarms and timers | In the clock app | As a notification |
| Open apps by name | Any installed app | Common apps |
| Play a song or video by name | On YouTube, or in a music app that supports it | Opens it |
| Search inside an app: YouTube, Amazon, Spotify… | Yes | Where the app has a link for it |
| Pause, next, volume | Yes | Not allowed by the system |
| Other settings pages | Opens the page, or does it as a task | Ultron's own page only |
| Brightness | Yes, after you allow it once | While the app is open |
| Calls, SMS, WhatsApp, email | Prepared, you press send | Prepared, you press send |
| Location, battery, clipboard | Yes | Yes |
| [Phone care](#phone-care-android): storage, cleaning, app sizes, uninstalling | Yes | Not allowed by the system |
| [What slows the phone down](#what-slows-the-phone-down-or-drains-it): storage, memory, heat | Yes; which app it is with [Shizuku](#control-over-apps-with-shizuku-android) | Not allowed by the system |
| [Block an app's internet](#block-an-apps-internet-android) | Yes | Not allowed by the system |
| Remove built-in apps, change what an app may use | Yes, with [Shizuku](#control-over-apps-with-shizuku-android) | Not allowed by the system |
| Flip Wi-Fi, Bluetooth, mobile data, location, dark mode, battery saver | Yes, with [Work in my apps](#work-in-my-apps-android); otherwise it opens the page | Not allowed by the system |
| Clear every app's cache, stop an app | Yes, with [Work in my apps](#work-in-my-apps-android) | Not allowed by the system |
| ["Hey Ultron"](WHAT-IT-CAN-DO.md#hey-ultron), also when the app is closed | Yes, from Android 10 on | Not allowed by the system |
| [Whole tasks in other apps](#work-in-my-apps-android), and a button on top of them | Yes; tasks need an AI model | Not allowed by the system |

Repeating calendar events are left to the calendar app, which asks which days to change.

**Instant commands** are understood on the phone itself, with no AI:
"open WhatsApp", "open YouTube and play Lonely by Akon", "pause", "volume 40",
"search shoes on Amazon", "turn on Bluetooth", "go home", "scroll down", "take a screenshot", "wake me at 7", "set a timer for 10 minutes",
"remind me in an hour to stretch", "call Mom", "brightness 40", "what's my battery",
"what's filling my phone", "clean my phone", "show my unused apps", "freeze Candy Crush",
"close Spotify", "clear all caches", "show bloatware", "block Chrome from the internet",
"which apps can use my camera", "don't let Chrome use my location", "why is my phone so slow",
"what's draining my battery".

**Playing from YouTube:** YouTube has no command to play something by name. Ultron reads
YouTube's search page, as a browser would, and opens the first video in the YouTube app. If
YouTube changes that page, you get the search results to tap instead. It says "Playing"
only when it hears sound.

**Speech** is turned into text by the phone's own speech service, and read aloud by its
own voice. Whether that works without internet depends on the phone and language.

## Phone care (Android)

The phone icon shows what fills the phone and helps you clear it. It needs the real
app, not Expo Go, and asks for two switches when you use what they are for:

| Switch in Android's settings | What it adds |
|---|---|
| All files access (up to Android 10: the storage permission) | Finding junk, duplicates, installers, old downloads, large files and what removed apps left behind |
| Usage access | How big each app is, and when you last used it (sizes need Android 8) |

- **You pick what goes.** Only junk is ticked for you: temporary files and unfinished
  downloads at least a week old. Photos, chat media and documents are never called
  junk, and chat backups are never listed.
- **Files go to a trash** and you can put them back. After 30 days they are deleted the
  next time you open Phone care. The space is free only once they are deleted. The trash is a hidden folder, `.ultron-trash`, so
  uninstalling Ultron leaves it behind: empty it first.
- **One copy always stays.** Duplicates have the same content, compared by a
  SHA-256 hash of the whole file, and the last copy can't be picked. A file that changed since
  the scan is left alone.
- **Android asks before every uninstall** and before clearing shared app caches
  (Android 11 and later).
- **The AI can't delete anything.** It can read storage and app sizes, open this
  screen, and start an uninstall that Android then asks you about.

### What slows the phone down, or drains it

Phone care, Speed first checks the phone as a whole: is it hot (Android 10 and later),
nearly full, short of memory, on battery saver, or on for more than a month? With
[Shizuku](#control-over-apps-with-shizuku-android) on Android 9 or later it also shows
which apps are behind it:

| | What you see | Where it comes from |
|---|---|---|
| Right now | How much of the processor each app uses | Measured over four seconds, without Ultron itself |
| Memory | What each app holds, and how much of that is only "kept ready" | Android's memory report |
| Battery | Each app's share since the last full charge, and how long it kept the phone awake with the screen off | Android's own estimate |

Tap an app to stop or limit it. The page only looks when you open it or tap
"Look again", so it costs nothing in between.

**It does not "boost" memory.** Android keeps apps ready in memory on purpose and takes
that memory back when it needs it. Closing them all makes a phone slower, because they
have to load again. "Boost my RAM" gets you that answer, with the real figures. What does
help an old phone: free storage, and removing, freezing or limiting what works in the
background.

### Control over apps, with Shizuku (Android)

Optional: [Work in my apps](#work-in-my-apps-android) clears caches, stops apps and flips
switches without it. Android keeps the rest away from normal apps. [Shizuku](https://shizuku.rikka.app),
a separate free app, can pass on that access, with no root. Phone care, Apps shows the
next step until it works.

| You can | What happens | Undo |
|---|---|---|
| Stop an app | It closes, and can't notify you until you open it | Open it |
| Freeze an app | It can't run and its icon disappears; its data stays | Unfreeze |
| Limit an app (Android 9 and later) | It only runs while you use it | Allow in background |
| Clear every app's cache | Temporary files go; accounts, chats and photos stay | Not needed |
| Switch Wi-Fi, Bluetooth, mobile data | It flips | Flip it back |
| Take away a permission, such as camera or location | The app closes and can't use it; it may ask you again | Allow it again |
| Freeze or remove a [built-in app](#apps-that-came-with-the-phone) | It is gone for you | Put it back |

**Setting it up**

1. Install Shizuku and open it.
2. Android 11 and later: connect to Wi-Fi and follow "Start via Wireless debugging"
   in Shizuku. Android 10 and older: Shizuku shows a command to run once from any
   computer. A rooted phone can start it directly.
3. In Ultron, open Phone care, Apps or Speed, and tap Allow.

Shizuku stops when the phone restarts. On Android 13 and later it starts itself again
when you're on a Wi-Fi network you marked "Always allow on this network"; otherwise
repeat step 2. Frozen and limited apps stay that way. It needs Android's developer options, and some banking apps won't open
while those are on.

**What keeps it safe**

- Ultron can run only the commands listed in
  [Actions.kt](modules/phone-care/android/src/main/java/expo/modules/phonecare/Actions.kt).
  Neither you nor the AI can give it another one.
- It leaves alone your home screen, keyboard, phone, messages and accessibility apps,
  device admins, Shizuku and itself.
- The AI can take a permission away, but never give one, and it can't remove built-in apps.
- By voice or text it asks before it stops, freezes or limits an app, takes a permission
  away, or clears caches.
- It looks at the result afterwards and says so when the phone didn't do it.
- Phone care, Undo lists each change to an app, with a button to reverse it.
- To take the access back, switch Ultron off in Shizuku.

### Apps that came with the phone

Phone care, Built-in shows which of them can go. The ratings and descriptions come from
[Universal Android Debloater Next Generation](https://github.com/Universal-Debloater-Alliance/universal-android-debloater-next-generation),
whose volunteers wrote down what 5,399 packages do. Ultron downloads version 1.3.1 of
that list (1.6 MB) when you ask for it, and checks that it is the exact file it expects.

| List | Their rating | What you can do |
|---|---|---|
| Can go | Recommended | Freeze or remove |
| Think first | Advanced | Freeze only |
| Not shown | Expert and Unsafe | Nothing: these can break the phone |

- **Freeze first.** It is the gentlest way to try life without an app, and its data stays.
- **Removing needs a second tap.** Android keeps a copy, so you can put the app back.
  It also means that removing frees little space.
- **Its data:** Android 14 keeps it. **Android 9 deletes it.** Versions in between
  aren't tested, so Ultron warns you there too.
- A large system update, or resetting the phone, can bring removed apps back.

### Block an app's internet (Android)

Phone care, Apps, then Block internet. It needs neither Shizuku nor root.

Ultron sets up a VPN on the phone that only the blocked apps go into, and that leads
nowhere. Other apps don't pass through it, and nothing is sent to a server. Android
asks you once, in its own words for any VPN, and shows a key at the top while it is on.

- **A phone can have one VPN at a time.** Starting another one ends the block. Ultron
  only replaces yours when you tap Block, and says so first.
- **There can be gaps.** After a restart the blocked apps are online until Android has
  started Ultron, up to a minute or so. If the phone ends the block's process, for example
  to save battery, Ultron puts it back at its next check, within about half an hour.
  After Android's "Force stop" it is off until you open Ultron.
- If the block can't come back by itself, Phone care says so, and so does a notification
  if you allowed those.
- An app you uninstall leaves the list, so block it again if you reinstall it.
- A blocked app can still show what another app fetches for it, such as a push message
  from Google Play services.

### Work in my apps (Android)

One switch in Android's settings, Accessibility, Ultron. It needs Android 9 or newer and no
other app. It gives Ultron three things:

| | What it does | AI model |
|---|---|---|
| A button on top of other apps | Tap to talk, hold to type. Questions and answers show on a card there | For questions |
| Fixed jobs in Android's settings | Flips switches, clears caches, stops an app, then goes back to your app | No |
| Whole tasks in your apps | Opens apps, reads their screens, presses buttons and types, from one app to the next | Yes |

**What you see during a task**

1. Ultron asks whether it may use that app: this time, always, or not. A second app gets
   its own question. Settings lists the apps with "always" and takes it back.
2. It works in the app while you watch. The button shows that it is busy.
3. Before it sends, buys, deletes, calls, shares, signs in or the like, a card shows the
   button and what is filled in. It presses only after your yes, also in an app with "always".
4. When Android itself asks something, such as "Allow the camera?", it waits for you.
5. It says what it did.

**To stop it:** tap the button, go to the home screen, or open Ultron.

**When nothing is asked of it,** it reads no screens. Android tells it which app comes to the
front, so that its card makes room for Android's own questions; that isn't kept or sent.

**What it never does.** You can't switch these off, and neither can the AI:

- **Use apps for banking, payments, investing, passwords, codes or identity papers,** or
  websites for those. It knows them by name, so it can miss one with an unusual name. You
  still have to allow each app, so say no there.
- **Read or fill a screen** that asks for a password, PIN, code or card number, or that the
  app protects from screenshots. It stops, and that part is yours. Android 10 and older don't
  tell whether an app protects a screen.
- **Open the security, account and accessibility pages in Android's settings,** or press
  anything on permission, install and Google sign-in pages.

**Good to know**

- From Android 14 on, apps can hide a screen from everything but real accessibility tools.
  Ultron respects that. Airplane mode is such a switch: it opens the page, and you tap.
- **What is on the screen goes to your AI service,** so think about who wrote what is there.
  Ultron blanks passwords, codes and card numbers that it recognises.
- It asks when it can't tell what a button does: one without a name, or in a language other
  than English or Hindi. If your phone is set to another language, it asks before every button.
- It judges a button by its words. An app that sends something with a button called "Next"
  would get past it. Watch it the first time in a new app.
- Text in an app could try to give Ultron orders. It is told to ignore that, but the rules
  above are what protects you.
- Typing adds to what is in a field. Replacing your own text needs your yes.
- Games, and apps that draw their own screen, can't be read.

The rules are in
[Screen.kt](modules/phone-care/android/src/main/java/expo/modules/phonecare/Screen.kt),
and are checked right before each press, outside the reach of the AI.

## Privacy and safety

- Changing or deleting a contact or event, deleting a reminder, and reading the
  clipboard each show you exactly what will happen and wait for your tap. The
  app's code writes that text, not the AI model.
- What Ultron looks up (a contact, your events, your location) goes to the AI model
  you set up. Settings has a switch for each kind.
- Your words go from the phone straight to that service, encrypted. An address without
  https is refused, except on the phone itself.
- What the AI reads from your phone is marked as data, so text inside a contact or an
  event is not meant to work as an instruction. No such mark is perfect: read the card
  before you tap yes.

## Develop

```bash
npm run typecheck
npm test
npm run web     # preview of the screens; the phone parts need the real app
```

The native part has its own tests. Run them in `android/`, which
`npx expo prebuild -p android` creates: `gradlew :phone-care:testDebugUnitTest`.

| | |
|---|---|
| `src/useUltron.ts` | One conversation: listen, think, speak, act |
| `src/brain.ts` | Talks to the AI model and runs the tools it asks for |
| `src/voice.ts` | Listening and speaking |
| `src/phone/tools.ts` | The phone tools the model is offered |
| `src/phone/commands.ts` | Instant commands and the tool groups |
| `src/phone/run.ts` | Everything that touches the phone |
| `src/phone/play.ts` | Playing and searching in other apps |
| `src/phone/screen.ts` | Using other apps: what is asked, and when it ends |
| `src/screens/Care.tsx` | The Phone care screen |
| `modules/phone-care/` | Its native part, in Kotlin |
| `…/Reach.kt`, `Bubble.kt` | The accessibility service, and the button on top of other apps |
| `…/Work.kt`, `Hands.kt` | Tasks for the AI, and the fixed jobs in Android's settings |
| `…/Wake.kt` | Hears "Hey Ultron" |
| `src/Orb.tsx` | The neural orb |

A new phone tool goes in `tools.ts`, `GROUPS` in `commands.ts` and `TOOLS` in
`run.ts`; a test checks that the first two agree.
