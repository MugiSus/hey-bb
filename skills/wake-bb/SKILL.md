---
name: wake-bb
description: Inspect or configure “hey bb” voice activation with Handsfree in BB Desktop on Linux, Windows or macOS.
---

Open **Settings → Installed plugins → wake-bb → Voice activation** on the desktop with the microphone. Choose **Listen on this desktop** and allow microphone access. The setup button can install Handsfree 0.1.6 with the user's approval. Handsfree requires a Realtime model and OpenAI access. Keep a desktop window open.

Use `bb wake-bb status` to check the listener. `bb wake-bb devices` lists desktops that respond and the APIs they expose without opening microphones. `bb wake-bb prepare` verifies bundled files and downloads nothing. Check `bb plugin logs wake-bb` for activation, reply and stop events.

Standby detection runs on the selected desktop. The desktop plays a cue when it recognizes the wake word. By default the user has five seconds to speak after Handsfree connects and after each reply. The three-second pause before a reply is separate. Use the Handsfree stop button to end a call, and **Stop listening** or `bb plugin config wake-bb set enabled false` to release the wake microphone.

With `confirm-farewell` enabled, a standalone goodbye or thank you can prompt for confirmation after a reply. Only a separate “end call” or “終了” utterance or the End button confirms it. The prompt pauses idle detection for up to ten seconds. Other speech cancels it. Manual Handsfree calls are independent.

`bb wake-bb updates` reports the release channel and whether automatic updates are effective. Users who installed an official Git version range can opt in to idle-time patch updates. Keep local source and ZIP installations under manual control. Removing a plugin deletes its settings and stored files.
