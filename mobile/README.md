# Usra mobile app

Expo (React Native) app for iPhone and Android, styled with HeroUI Native and the design tokens in `global.css`.
All data is fictional demo data from `src/data/demo.ts`; nothing is sent anywhere.

## Run it

```bash
npm install
npx expo start
```

- **On your phone:** install Expo Go, join the same Wi-Fi as this computer, and scan the QR code.
- **iPhone simulator:** press `i`. **Android emulator:** press `a`.

No Apple or Google developer account is needed for this.

If a screen looks squashed or unstyled after a code change, restart with `npx expo start --clear`.

## Check it

```bash
npm run typecheck
npm run lint
npx expo-doctor
```

The app follows the phone's language direction. Expo Go on iOS has no Arabic version, so to preview right-to-left in the simulator
(with `npx expo start` running):

```bash
xcrun simctl terminate booted host.exp.Exponent
xcrun simctl launch booted host.exp.Exponent -RCTI18nUtil_allowRTL YES -RCTI18nUtil_forceRTL YES
xcrun simctl openurl booted exp://127.0.0.1:8081
```
