# wake-bb

[日本語](README.ja.md)

Say **“hey bb”** (“hey bee bee”) to start a [Handsfree](https://github.com/swairshah/bb-handsfree/tree/v0.1.6) voice call in BB Desktop. Wait for the three-note chime, then speak. You have five seconds to start speaking after the chime and another five seconds after each reply. Speak in that window to continue. If you stay quiet, the call ends and listening resumes. You can also use the Handsfree stop button.

## Install

Use [BB Desktop](https://getbb.app/download) 0.51 or later with plugin SDK 0.6.216 or later. The desktop targets are Linux, Windows and macOS. BB currently labels the Linux and Windows installers alpha. See [BB platform support](https://github.com/get-bb/bb#use-bb) for system requirements, including Git for Windows on native Windows.

- **From a packaged ZIP** — Extract the entire archive, keep the folder in a permanent location and install the extracted `wake-bb` folder as a local plugin. From the directory containing that folder, run `bb plugin install ./wake-bb`. The packaged ZIP contains the runtime dependencies. GitHub's automatic source archives do not.
- **From Git** — If you have access to this version in Git, install its URL or pinned ref with BB. For a release tagged `v0.2.0`, the command is `bb plugin install git:https://github.com/MugiSus/wake-bb.git@v0.2.0`. BB installs the dependencies with its bundled npm.
- **From a source checkout** — Run `npm ci --ignore-scripts` and `bb plugin install .` in the checkout.

Review the source before you approve an install. BB plugins run with full trust. No Python environment, PulseAudio tools, keyboard remapper, external controller or separate model download is required.

## First use

1. In the **desktop app on the computer with your microphone**, open **Settings → Installed plugins → wake-bb → Voice activation**. The first-run **Set up** notification opens the same page.
2. Choose **Listen on this desktop**. If Handsfree is missing, **Install Handsfree & enable** offers [swairshah/bb-handsfree 0.1.6](https://github.com/swairshah/bb-handsfree/tree/a1cf21c64a0a27e4046d7d67f0af4d12ec33055a). An existing installation is kept. Handsfree needs a Realtime model and OpenAI access via a supported Codex sign-in or API key. If prompted, finish that in Handsfree, then return to wake-bb.
3. Allow microphone access. Keep a BB Desktop window open, even while another app has focus. Say **“hey bb”**. Closing all windows or putting the computer to sleep suspends voice activation. The web and mobile clients do not start a listener.

Only the selected desktop listens. To move, open the same settings on the other computer and choose **Move listening to this desktop**. The new desktop starts with its system default input. The **Wake microphone** menu lists available inputs after permission is granted. Handsfree has its own call microphone selection.

## Settings

| Setting | Default | Effect |
| --- | --- | --- |
| `enabled` | Off | Opt in to background detection. Turn off to release the wake microphone. Stop an ongoing call in Handsfree. |
| `desktop-host-id` | Empty | Set for you when you choose a desktop. |
| `microphone` | Empty | Use the system default or select an input. Clear old PulseAudio source names when upgrading. |
| `threshold` | 0.10 | Lower values make “hey bb” easier to trigger. Raise this if activation is too frequent. |
| `speech-pause-ms` | 3000 | Requested server VAD silence duration before the assistant replies. |
| `idle-timeout-ms` | 5000 | How long to wait for speech after the chime or after a finished reply. |

The two timing controls apply to wake-started Realtime calls. The idle timer reacts to speech and playback events. It does not use a local volume threshold. No key bindings are added or changed by wake-bb.

## Privacy and diagnostics

Standby audio goes from the desktop microphone through a Web Audio worklet to a local [Sherpa-ONNX](model/README.md) WebAssembly worker. Only state changes, device capabilities on request and call coordination data go to BB. Wake-bb does not store raw audio or write transcripts to its logs. A detection can start a real call, including a false trigger. During calls [Handsfree](https://github.com/swairshah/bb-handsfree/tree/v0.1.6) sends microphone audio to OpenAI and manages its own session history.

- `bb wake-bb status` reports the selected desktop, current listening phase, timing and session state.
- `bb wake-bb devices` lists responding BB desktop windows by host and their available audio, WebAssembly, WebRTC and locking APIs. It does not open microphones or verify permissions.
- `bb wake-bb prepare` verifies bundled assets and model hashes. This is optional and downloads nothing.
- `bb plugin logs wake-bb` shows listener, activation, reply and stop events. For service connection problems, inspect `bb plugin logs handsfree` privately.

If the status is `blocked`, allow BB in your operating system's microphone privacy controls and choose **Retry**. If `unavailable`, select an available input. If the call cannot start, open a full-size BB composer and confirm Handsfree can start manually. Integration currently uses Handsfree's accessible controls, session RPCs and Realtime channel. Changes to Handsfree can affect compatibility.

[Contributing](CONTRIBUTING.md) · [Detector files and license](model/README.md)
