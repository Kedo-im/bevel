# Bevel App for the desktop

The Bevel app's web build in an Electron window, for Mac, Windows and Linux. One codebase with the phone: the screens live in `app/`, and windows at least 960 points wide get the desktop layout there (`app/src/ui/Sidebar.tsx`: a sidebar with New chat, Home, Chats, Library, Settings, recent chats and the Bevel's connection, and a centred column of at most 880). Light and dark follow the computer's setting.

```bash
cd desktop
npm install
npm run web      # builds the app for the web into desktop/web (again after changing app/)
npm start        # opens the window
npm run dev      # the window on Expo's dev server instead (run `npx expo start` in app/ first)
```

## How it talks to a Bevel

The page is served from `app://bevel` (`main.mjs`), which Bevel Core allows by default (`corsOrigins` in `core/src/config.ts`). From there it pairs and talks to a Bevel exactly like the phone: by address and code, over the encrypted link. Tested 16 Dec 2026 against a demo Core on this computer, by `127.0.0.1` and by its Wi-Fi address: pairing, asking, sources, light and dark, and the narrow layout.

## What the window allows

- Only the app's own code runs (a content security policy on the page). It may connect to any address, because a Bevel's address on the network varies.
- Links to the web (sources, Stripe, help) open in the browser, never inside the app.
- The camera (scanning a pairing code), the clipboard and the local network; nothing else.
- Conversations and the pairing are kept in the window's storage (`localStorage`), as in a browser. Before shipping, move the pairing token to the system keychain (Electron `safeStorage`) the way the phone uses the Keychain.

## Not yet

- Installers and updates: `electron-builder`, signing and notarizing for the Mac, signing for Windows, and auto-update.
- `bevel://pair?…` links opening the desktop app.
- A tray or menu-bar icon with the Bevel's status, and USB-C (the desktop is the natural home for the cable link).
