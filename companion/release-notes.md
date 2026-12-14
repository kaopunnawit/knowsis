The Knowsis App: the Companion as one program, with nothing to install, for Windows and for Macs with Apple silicon.

With it running, Knowsis Studio shows what the Knowsis App adds (on a Mac, in Chrome, Edge or Firefox; see below): Continue with ChatGPT on AI connections, and on the Lecture screen a lecture file or link transcribed on this computer. Speech-to-text runs on the processor in this download, which is slow for a long lecture; a graphics card needs the Companion from source.

When a newer release is out, the Knowsis App asks in a pop-up whether to download it, when it starts and every 24 hours while it stays open: **Yes** downloads the update, replaces this Knowsis App with it and starts it again; anything the App is transcribing at that moment stops. If the App cannot update itself where it is (on a Mac, it must be in your Applications folder, not in Downloads or on the disk image), it says why and opens the download in your browser instead. **No** does nothing until it asks again, and it does not ask while a transcription is running.

## Windows (64-bit)

1. Download `KnowsisApp.exe` below and open it.
2. Windows may say "Windows protected your PC", because the program is not signed. Choose **More info**, then **Run anyway**.
3. A window opens and says the Knowsis App is running, and Knowsis Studio opens in your browser. Close the window to stop the Knowsis App.

## macOS (Apple silicon: M1 or newer, with macOS 14 Sonoma or newer)

1. Download `KnowsisApp-mac.dmg` below and open it.
2. Move **Knowsis App** into your **Applications** folder (drag it onto the shortcut beside it) and double-click it. macOS says it cannot open Knowsis App, because the download is not notarized by Apple (notarizing needs a paid Apple Developer ID). Click **Done** or **Cancel** on the alert.
3. Open the Apple menu (top left of the screen) and choose **System Settings**.
4. Click **Privacy & Security** in the sidebar, then scroll down to **Security**.
5. Click **Open Anyway** next to the message about Knowsis App. The button typically stays for about an hour after you try to open the app.
6. Enter your Mac login password or use Touch ID, then confirm to open the app.
7. A small window says the Knowsis App is running, and Knowsis Studio opens in Chrome, Edge or Firefox (your default browser first, if it is one of them). Close the window, or choose Quit (Command-Q), to stop the Knowsis App.

Apple's guide [Open a Mac app from an unknown developer](https://support.apple.com/guide/mac-help/open-a-mac-app-from-an-unknown-developer-mh40616/mac) describes steps 3 to 6. On macOS 14 Sonoma, Apple's guide for that version says instead: in the Finder, Control-click the app icon, choose **Open** from the shortcut menu, then click **Open**.

macOS asks only this once: it saves the Knowsis App as an exception to your security settings, and from then on it opens with a double-click.

On a Mac, Knowsis Studio reaches the Knowsis App from Chrome, Edge or Firefox, not from Safari yet ([#435](https://github.com/kaopunnawit/knowsis/issues/435)): Safari does not let the Studio's secure (https) page reach the Knowsis App's plain http address on your Mac. So the Knowsis App never opens the Studio in Safari, and if none of the three is installed, its window says so: install one, then click **Open Knowsis Studio**. Chrome may ask to let the Studio look for and connect to devices on your local network (Chrome's **Local network access** permission); allow it, because that is how the Studio reaches the Knowsis App.

There is no download for Intel Macs or for Linux. On Linux, run the Companion from source; `companion/README.md` says how, and why Intel Macs have no download yet.
