# wake-bb

Say **hiya bb** (high-yuh bee bee) to start Handsfree from any app on your Linux desktop. A short vibraphone chime plays when the call is ready. You have five seconds to start speaking after the chime, and another five seconds after each reply finishes. Start speaking within that window to keep the call going. After five seconds of silence at either point, wake-bb ends the Handsfree call and listens for **hiya bb** again.

The wake-word detector runs locally on the bb server and uses the selected PipeWire or PulseAudio microphone. Handsfree uses its configured voice service once the call connects.

## installation

Use bb 0.51 or newer with [Handsfree](https://github.com/swairshah/bb-handsfree) 0.1.6 and a Realtime voice model. The bb server and desktop run on the same Linux host. Setup uses the desktop launcher at `/usr/bin/bb`, Python with `venv`, PulseAudio-compatible `parec`, `curl`, and `tar`.

From the repository directory:

```sh
npm ci
bb plugin install . --yes
bb wake-bb prepare
bb machine list
bb plugin config wake-bb set desktop-host-id 'replace-with-the-desktop-host-id'
bb plugin config wake-bb set enabled true
bb wake-bb status
```

`bb wake-bb prepare` sets up the local detector and downloads the checked model into bb plugin storage. Use `bb machine list` to find the host ID of the desktop running the microphone.

## settings

Use **Settings → Installed plugins → wake-bb** or `bb plugin config wake-bb set <setting> <value>`.

| Setting | Default | Function |
| --- | --- | --- |
| `enabled` | `false` | Keep the local wake-word listener running. |
| `desktop-host-id` | Empty | Choose the machine whose desktop starts the call. |
| `microphone` | `@DEFAULT_SOURCE@` | Choose a PulseAudio-compatible input. List them with `pactl list short sources`. |
| `threshold` | `0.10` | Set wake-word sensitivity. Lower values make it easier to trigger. |
| `speech-pause-ms` | `3000` | How long Realtime waits for the end of an utterance before replying. |
| `idle-timeout-ms` | `5000` | How long Handsfree waits for speech after the chime or the end of a reply. |

`bb wake-bb status` reports the current listener and call state. Use `bb plugin logs wake-bb` to inspect activation and call events.

## sound credit

`ready-chime.wav` uses Versilian Studios’ `Vibes_soft_C5_v2_rr1_Main.wav`, trimmed to about 1.5 seconds and lowered in volume. [Source recording](https://github.com/sgossner/VCSL/blob/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/Idiophones/Struck%20Idiophones/Vibraphone/Soft%20Mallets/Vibes_soft_C5_v2_rr1_Main.wav) · [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)
