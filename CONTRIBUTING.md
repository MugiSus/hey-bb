# Contributing to wake-bb

Use a GitHub issue for a setup problem, activation report or feature proposal. Include your OS, the versions of BB, wake-bb and Handsfree, the input type, relevant timing settings, and what happened. For an incorrect wake or stop, include the approximate time and relevant lines from `bb plugin logs wake-bb`. Remove identifiers, device names and personal information. Keep audio, transcripts, API keys and account files private.

Discuss changes to the wake phrase, data flow, permissions or Handsfree interface before sending a large patch. For a focused change, branch from the default branch and open a pull request that describes the user-visible effect, platforms used, and any gaps in verification. Update the setup instructions if behavior changes.

For local development use `npm ci --ignore-scripts`, `npx tsc --noEmit` and `bb plugin build`. Installing a local checkout replaces the active wake-bb source. Choose a time outside a live call. Use `bb plugin reload wake-bb` to pick up a rebuilt local version.

Review focuses on permission boundaries, impact on false triggers, release of the microphone, compatibility across desktops and keeping manual calls independent. Changes to Handsfree itself belong in its [upstream project](https://github.com/swairshah/bb-handsfree). Link any related discussion so reviewers can see which interface is available.

The model and runtime carry their own [license notices](model/README.md). This repository has no separate license for wake-bb source code yet. Please discuss licensing with the maintainer before submitting code.
