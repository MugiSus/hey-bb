---
name: wake-bb
description: Inspect or configure howdy bb voice activation of Handsfree on the bb Linux desktop.
---

**bb wake-bb status** checks the local detector. **bb wake-bb prepare** installs its Python dependencies and keyword model in plugin storage. Set `desktop-host-id` and `microphone` in the wake-bb plugin settings.

The bb server runs the local microphone listener. Saying **howdy bb** starts Handsfree with a ready chime. A wake-started Realtime call ends after five seconds of silence while waiting for the first utterance or after a reply finishes. A follow-up spoken in that window keeps the call open.

Use `bb plugin config wake-bb set enabled false` to release the background microphone.
