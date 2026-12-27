# Travian Task Queue — Sinix Edition

A userscript for organizing building-upgrade and troop-training tasks across multiple Travian villages.

> **Development status: Beta.** Test carefully on your server before relying on automated actions.

## Features

- Persistent task queue for building upgrades and troop training.
- Multi-village task management.
- Manual task ordering and resource-aware priority.
- Automatic navigation to the village and building associated with a task.
- Configurable refresh behavior.
- Customizable interface themes, width, opacity, and position.
- Local persistence of tasks and settings.

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/).
2. Open the stable userscript file:
   [Travian Task Queue — Sinix Edition](https://raw.githubusercontent.com/isinax/travian-task-queue-sinix/main/Travian_Task_Queue_Sinix_Edition.user.js)
3. Confirm installation in Tampermonkey.
4. Open Travian and configure the task queue.

Tampermonkey checks the script's `@updateURL` for future updates.

## Latest version

**v2.9.0**

### v2.9.0 highlights

- Fixed village-slot detection on `/building` pages (`inslot` is used for the village slot; `id` identifies the building).
- Building tasks now represent exactly one upgrade; no target-level tracking is used.
- Building tasks navigate directly to the selected building in the correct village.
- A task is removed only after the game accepts the upgrade request.
- Uncertain or rejected requests are marked for manual confirmation instead of being automatically retried, preventing duplicate upgrades.

See [CHANGELOG.md](CHANGELOG.md) for version history.

## Compatibility

- Travian Legends browser version.
- Tampermonkey.
- Chromium-based browsers and other browsers supported by Tampermonkey.

Compatibility may vary with Travian server interfaces and game updates.

## Important notes

- This is an independent community project and is not affiliated with, endorsed by, or officially connected to Travian Games.
- Automated interactions depend on the game interface and may need adjustments when Travian changes its pages or behavior.
- The script has been syntax-checked, but v2.9.0 has not yet been verified on every live Travian server.

## Contact

Sina.badboy@gmail.com
