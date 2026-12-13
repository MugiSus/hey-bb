# hey-bb

[日本語](README.ja.md)

Say “hey bb” to start a Handsfree voice call while you work in another app. Keep a BB Desktop window open on the computer with your microphone.

## Install

Use [BB Desktop](https://getbb.app/download) 0.51 or later on Linux, Windows or macOS. Run this command to install hey-bb:

```sh
bb plugin install "git:https://github.com/MugiSus/hey-bb.git@^0.5.0"
```

Open **Settings → Installed plugins → Hey BB → Voice activation**. Choose **Listen on this desktop** and allow microphone access. If prompted, choose **Install Handsfree & enable**, then set up a Realtime model and OpenAI access in [Handsfree](https://github.com/swairshah/bb-handsfree/tree/v0.1.6).

For a manual install, download the plugin ZIP and checksum from [Releases](https://github.com/MugiSus/hey-bb/releases). Verify the ZIP, extract it somewhere permanent and run `bb plugin install ./hey-bb` from its parent folder. For a source checkout, run `npm ci --ignore-scripts` followed by `bb plugin install .`.

If you have the older `wake-bb` plugin, disable it before enabling `hey-bb`. BB stores settings separately for each plugin ID.

## Make a call

Say “hey bb”. You'll hear a click when hey-bb recognizes you. Start speaking once Handsfree connects. By default, you have five seconds to speak at the start of a call and after each reply. If you stay quiet, the call ends and hey-bb listens for you again.

You can hang up with the Handsfree stop button. You can also say “goodbye” to end the call. Turn off **Listen for the wake word** in hey-bb settings to turn off the wake microphone.

Hey BB processes the wake word on your desktop. It doesn't save recordings or transcripts. During a call, Handsfree sends audio to OpenAI. To identify the call it started, Hey BB reads Handsfree session records, which can include conversation text.

## Settings and troubleshooting

Wake-started calls use your Handsfree prompt by default. For a different prompt, open **Hey BB → Configuration**, turn off **Use Handsfree prompt**, enter your instructions and leave the field to save. They apply to the next wake-started call.

Use **Microphone** to choose an input. If “hey bb” rarely works, lower **Detection threshold**. Raise it if calls start by accident. You can also adjust how long Handsfree waits for a reply.

Run `bb hey-bb status` to see whether the desktop is listening. If microphone access is blocked, allow BB to use the microphone in your OS settings and choose **Retry**. If recognition works but the call doesn't start, try starting Handsfree from a full-size BB composer.

Git installations using the version range above can opt into **Automatically install patch releases**. To update manually, run `bb plugin update hey-bb`.

[Contributing](CONTRIBUTING.md) · [Release guide](RELEASING.md) · [Wake-word model and license](model/README.md)
