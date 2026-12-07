# Huddle

Turn the phones in a room into one big speaker. One phone hosts the party, friends join by scanning a QR code, and everyone plays the same music at the same moment over local Wi-Fi or a hotspot.

> **Huddle is still in development.** Things can break or change, and syncing across many different phones has not been fully tested yet. Bug reports are welcome.

## Features

- **Host from an Android phone.** No laptop or cloud server needed.
- **Join by QR code.** Guests can use the Huddle app or just their phone's browser.
- **Works offline.** Everything stays on your local network.
- **Timing calibration.** *Sync everyone* listens to each phone and lines them up, with Quick and Deep options.
- **Music library and queue.** Add songs, queue them, swipe to manage them and see their cover art.
- **Phone audio sharing.** Send the sound from other apps on the host phone to everyone.
- **Lights.** Turn the phones into a light show.
- **Light and dark themes.**


## Getting started

1. Install the Huddle app on the host phone.
2. Connect everyone to the same Wi-Fi network, or to the host's hotspot.
3. Open Huddle and choose **Host a party**.
4. Friends scan the QR code to join.
5. Add some music, tap **Sync everyone**, and press play.

## Requirements

- Android 7.0 or newer for the app.
- Android 10 or newer for phone audio sharing. Some apps block their sound from being captured.
- Any modern phone browser for guests without the app.

## Development

Huddle has two ways to host: the Android app in `host-app/`, and a Node.js server for testing on a computer. Both serve the same web pages.

### Run on a computer

You need [Node.js](https://nodejs.org) 24 or newer.

```bash
npm install
npm run dev
```

Open `http://localhost:8080/host` on the computer, then scan the QR code with your phone. Songs are stored in the `music/` folder.

### Build the Android app

You also need Android Studio with the Android SDK, and `JAVA_HOME` and `ANDROID_HOME` set.

Run `npm run dev` in the project root once first (then stop it). This creates the sync test sounds that the app bundles.

```bash
cd host-app
npm install
node scripts/copy-web.mjs
npx expo prebuild --platform android --no-install
cd android
./gradlew assembleRelease
```

The APK is written to `host-app/android/app/build/outputs/apk/release/`.

Run `node scripts/copy-web.mjs` again after changing anything in `client/` or `public/`.

### Checks

```bash
npm test
npm run typecheck
```

## Project layout

| Folder | What is in it |
| --- | --- |
| `client/` | Host and guest web pages (TypeScript) |
| `public/` | HTML, styles, fonts and images |
| `shared/` | Protocol, clock sync, calibration and playlist logic |
| `server/` | Node.js server for development |
| `host-app/` | Expo / React Native app with a Kotlin server module |
| `tests/` | Unit tests |

## Built with

TypeScript, React Native (Expo), Kotlin, WebSockets and the Web Audio API.

Fonts: Plus Jakarta Sans and Instrument Serif, both under the SIL Open Font License.
