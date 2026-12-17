# What the Ultron app can do

Ultron is an assistant for your Android phone. You talk or type, from any app, and it does
the job. It runs on the phone alone: no PC, no server of ours, and no second app to install.

**Tested so far:** on Android 9 and 14 emulators, with a stand-in for the AI. On a real
Redmi Note 9 (Android 12) it installs and opens apps; complex tasks are not proven there yet.

How to install it and set it up: [STEPS.md](STEPS.md).

## What each part needs

| You set up | You get |
|---|---|
| Nothing | [Simple commands](#simple-commands), [cleaning files](#clean-the-phone), and blocking an app's internet |
| + one switch, **Work in my apps** | [Ultron's button on top of every app](#from-any-app), switches, clearing caches, stopping apps |
| + an AI key | Questions, conversation, and [complex tasks](#complex-tasks) |
| Shizuku, optional | [Freezing apps and other deep control](#the-optional-extra-shizuku) |

## From any app

With "Work in my apps" on, a small round button stays on top of your other apps.

- **Tap it** and talk. **Hold it** and type.
- The answer, and every question, shows on a card right there. You stay in your app.
- **It works on the screen you are looking at:** "Open Asha's profile", "Open messages in
  LinkedIn", "Like this post". When the thing is plainly on the screen, Ultron taps it
  without the AI. Otherwise the AI gets the screen to work with.
- "Still not opened" or "Try again" repeats your last request.
- **It talks back:** answers, problems and questions are spoken. If you asked by voice, you can
  answer a question with "yes", "no" or "always". Deleting and paying still need a tap.
- No sound? Settings, **Test the voice** tells you why.
- While Ultron works, the button turns into a stop button.
- Drag it to another place, or hide it in Settings. It never shows on the lock screen.

## "Hey Ultron"

Switch it on in Settings, or on Ultron's first page. Android 10 or newer, with "Work in my
apps" on. Then, in any app, also when Ultron is closed and after a restart:

1. Say **"Hey Ultron"** and wait for **"Yes?"**
2. Say what you want. What you say before "Yes?" is not heard.

- **With the screen off** it lights the screen and listens. You can switch that part off.
- **While the phone is locked** it only tells the battery level, controls music and volume, and
  switches the flashlight. For anything else it asks you to unlock the phone first, because
  anyone nearby could say its name.
- **During calls, and while another app records,** it doesn't listen for its name.
- **It knows its name, not your voice.** Someone else, or a video, can call it too.
- It listens for "Hey Ultron" in English, whatever language you set.
- Android shows its microphone dot and a notification all the time. **Turn off** is in the
  notification.

**Tested** on the Android 14 emulator with computer voices: it reacted at normal and slow speed
every time, to very fast speech about half the time, and to 18 minutes of other talk never.
Not tested yet: people's real voices, a noisy room, loud music, and how much battery it uses.

## Complex tasks

Say the whole job in one sentence. Ultron plans it, opens the apps, reads the screens, taps
and types, and goes from one app to the next.

**These kinds of work ran from start to finish on both emulators,** in practice apps and in
Android's own Contacts and Settings:

| Kind of work | What ran |
|---|---|
| One job across several apps | Made a new contact in Contacts, then wrote and sent a message about it in another app |
| Write and send | Filled in a message, asked you, sent it |
| Change something you wrote | Replaced a note, after showing the old and new text |
| Delete something | Asked first, then pressed Delete and its "are you sure" |
| Find something deep in a page | Scrolled a long list and opened the right row |
| Read and tell you | Read the app in front and reported what was there |
| Go through Android's settings | Went several pages deep to find and flip a setting |
| Clear the cache of your apps | Opened each app's page, cleared it, came back to your app |
| Get past interruptions | Waited while Android asked for a permission, then went on |

**Things to try on your phone.** They use the same abilities. How well each one goes depends
on your AI model and on how the app is made, so watch the first time:

- "Find the cheapest running shoes under 2000 on Amazon and tell me the top three"
- "Read my last message from Asha on WhatsApp and write a reply that I'm on my way"
- "Open Maps, find a petrol pump near me that is open now, and start the route"
- "Look up tomorrow's weather, and send it to Mom on WhatsApp"
- "On YouTube, find a 10 minute yoga video and save it to Watch later"
- "Find Rahul's number in my contacts and add it to my note called Office"
- "Order the same thing as last time on Swiggy": it fills the basket, and stops at payment
- "Search for Physics notes in my email and tell me what the newest one says"
- "Add milk, eggs and bread to my shopping list"
- "Make the text on my phone bigger"
- "Which of my apps use the most space? Then clear all caches"
- "What does this page say? Make it short": about the app that is in front

**What slows it down or stops it:** games and apps that draw their own screen can't be read,
and a free AI model may be slow or take a wrong turn. It stops after 60 steps.

## Simple commands

These work at once, without an AI key. They are in English; for Hindi, add an AI key.

| Say or type | What happens |
|---|---|
| "Open WhatsApp" | Opens the app |
| "Open YouTube and play Lonely by Akon" | Finds the video and plays it. Needs internet |
| "Play Kesariya on Spotify" | Asks that app to play it. Works in apps that support Android's command for it |
| "Search running shoes on Amazon" | Opens the app, or the browser, with the search filled in |
| "Pause", "Next song", "Volume 40" | Controls what is playing |
| "Wake me at 7", "Set a timer for 10 minutes" | Sets it in your clock app |
| "Remind me in an hour to stretch" | A notification at that time |
| "Call Mom" | Opens the dialer with the number; you press call |
| "Brightness 40" | Changes it, after you allow it once |
| "What's my battery" | Tells you |
| "Turn on Bluetooth", and Wi-Fi, mobile data, location, dark mode, battery saver, flashlight | Flips it * |
| "Turn on airplane mode" | Flips it *. On Android 14 and newer it opens the page and you tap the switch |
| "Clear all caches" | Asks you, then clears them one by one * |
| "Close Spotify" | Asks you, then stops it * |
| "Go home", "Back", "Scroll down", "Take a screenshot", "Lock my phone" | Presses it for you * |
| "Show my notifications", "Recent apps", "Quick settings" | Opens it * |
| "What's filling my phone", "Clean my phone" | Opens Phone care |
| "Why is my phone so slow" | Shows what it found |
| "Block Chrome from the internet" | Asks you, then does it |
| "Freeze Candy Crush", "Don't let Chrome use my location" | Asks you, then does it. Needs Shizuku |

\* Needs "Work in my apps". Without it, Ultron opens the right page for you, or shows how to
switch it on.

## With an AI key

- Ask anything, by voice or text, in English or Hindi.
- **Contacts:** find, add, change and delete.
- **Calendar:** see, add, change and delete events.
- **Reminders:** set, list and delete.
- **Messages:** prepares an SMS, WhatsApp message or email.
- **Where you are, maps, web search, clipboard.**

Before it changes or deletes a contact or event, it shows you exactly what will happen and
waits for your tap.

## Clean the phone

Open Phone care, the phone icon at the top.

- Finds junk, duplicates, large files, old downloads, installers and what removed apps left.
- You pick what goes. It goes to a trash first, and you can put it back for 30 days.
- The last copy of a file always stays. Chat backups are never listed.
- Clears the cache of every app, without another app's help.
- Lists your apps by size and by how long you haven't used them.

**Speed** checks heat, storage and memory. It does not "boost RAM": closing everything makes
a phone slower, because apps have to load again.

## When it asks you

- Before it uses an app for the first time in a request. "Always" remembers the app.
- Before it sends, buys, calls, deletes or replaces something, every time. It shows you the
  button and the text.

It refuses, whatever you or the AI say:

- Apps and websites for banking, payments, investing and passwords. It knows them by name
  and could miss an unusual one. If it ever asks to use one, say no.
- Screens that ask for a password, a code or a card.
- Screens that an app protects from being read. **On Android 10 and older it can't recognise
  those,** so stay with it there.
- The security, account and accessibility pages in Android's settings.

## The optional extra: Shizuku

Android keeps some controls away from every normal app. Shizuku is a separate free app that
can pass them on. You need it only for these:

| You can | Undo |
|---|---|
| Freeze an app: it can't run, its data stays | Yes |
| Let an app run only while you use it | Yes |
| Take away its camera, location and other permissions | Yes |
| Remove apps that came with the phone | Yes, but Android 9 deletes the app's data |
| See which apps use the processor, memory and battery | Not needed |

## What it can't do

- **Pay, or unlock the phone.** That stays yours.
- **Bypass Android's protection,** or read other apps' stored data.
- **Delete files by AI.** Only you can, in Phone care.
- **Most of this on an iPhone.** Apple doesn't allow it. The iPhone version has the assistant
  only, and has not been built or tested.

## Your privacy

- Your AI key stays on your phone, in Android's protected storage.
- Your questions, and what Ultron looks up for them, go to the AI service you choose.
- During a task, that includes what is on the screen of the apps you allowed. Ultron doesn't
  read the screen when you haven't asked for anything.
- To play something from YouTube, Ultron looks it up on YouTube's website.
- For "Hey Ultron", the phone itself checks the sound from the microphone, all the time. That
  sound is not kept or sent.
- Simple commands don't go to the AI. Speech is turned into text by your phone's own speech
  service, which may use the internet.
- Settings has a switch for each kind of access.

More detail: [README.md](README.md).
