## Talk while you work

Keep a BB Desktop window open and say **“hey bb”** (“hey bee bee”) while you work in any app. Two muted clicks spaced 125 ms apart tell you when Handsfree is ready. Speak within five seconds to start your request. After each reply, speak again to continue or let that window pass to end the call. You can also stop it with Handsfree's stop button.

Say **“goodbye”** on its own to bring up a confirmation. Say **“end call”** to hang up, or keep talking to dismiss it. If you do not answer within ten seconds, the usual idle countdown starts again.

## Choose one desktop

Open **Settings → Installed plugins → wake-bb → Voice activation** on the computer with your microphone. Choose **Listen on this desktop** and allow microphone access. The setup screen offers to install [Handsfree 0.1.6](https://github.com/swairshah/bb-handsfree/tree/v0.1.6) if needed. Handsfree needs an OpenAI Realtime model and a supported sign-in or API key.

The detector uses the default input. In settings you can change the microphone, sensitivity, pause before a reply and wait for a follow-up. Move listening to another computer from its desktop settings. Wake-bb adds no keyboard shortcuts.

## Where audio goes

The desktop processes standby audio locally using a bundled keyword model. A detection can start a call, including an accidental detection. Handsfree sends call audio to OpenAI. Use **Stop listening** to release the wake microphone. Voice activation needs an open desktop window.
