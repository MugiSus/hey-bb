# Contributing to hey-bb

Use a GitHub issue for a setup problem, activation report or feature proposal. Include your OS, the versions of BB, hey-bb and Handsfree, the input type, relevant timing settings, and what happened. For an incorrect wake or stop, include the approximate time and relevant lines from `bb plugin logs hey-bb`. Remove identifiers, device names and personal information. Keep audio, transcripts, API keys and account files private.

Discuss changes to the wake phrase, data flow, permissions or Handsfree interface before sending a large patch. For a focused change, branch from the default branch and open a pull request that describes the user-visible effect, platforms used, and any gaps in verification. Update the setup instructions if behavior changes.

For local development use Node.js 24, `npm ci --ignore-scripts`, `npx tsc --noEmit` and `bb plugin build`. Installing a local checkout replaces the active hey-bb source. Choose a time outside a live call. Use `bb plugin reload hey-bb` to pick up a rebuilt local version.

BB bundles [app.tsx](app.tsx) and [server.ts](server.ts). The microphone worklet and detector worker run in separate browser contexts. Edit their TypeScript in [src/audio](src/audio). The [asset routes](src/server/assets.ts) strip types with Node and serve the modules at the existing JavaScript URLs. Keep imports type-only unless the server also serves the imported module at that URL. Run `bb hey-bb prepare` to check the installed files.

[src/desktop/realtime.ts](src/desktop/realtime.ts) connects to Handsfree and configures its Realtime session. [src/desktop/conversation.ts](src/desktop/conversation.ts) tracks speech, playback and hangup decisions. On the server, [src/server/calls.ts](src/server/calls.ts) owns the wake session and [src/server/desktops.ts](src/server/desktops.ts) tracks the listening desktop.

Review focuses on permission boundaries, impact on false triggers, release of the microphone, compatibility across desktops and keeping manual calls independent. Changes to Handsfree itself belong in its [upstream project](https://github.com/swairshah/bb-handsfree). Link any related discussion so reviewers can see which interface is available.

The model and runtime carry their own [license notices](model/README.md). This repository has no separate license for hey-bb source code yet. Please discuss licensing with the maintainer before submitting code.
