# Travian Task Queue — Sinix Edition

**A smart task scheduler for Travian.**

Travian Task Queue is a userscript designed to automate and organize building upgrades and troop training tasks across multiple villages.

Instead of repeatedly checking resources and manually starting every upgrade, you can add tasks to a queue and let the scheduler monitor their progress.

> **Development status: Beta**
>
> This project is under active development. Some features and scheduling behaviors still require testing on live Travian servers.

---

## Features

### 1. Task Queue Management
- Add building upgrade tasks.
- Add troop training tasks.
- Keep tasks in a persistent queue.
- Pause, resume, reorder, and remove tasks.
- Keep unfinished tasks queued until their requirements are met.

### 2. Multi-Village Support
- Manage tasks across multiple villages.
- Associate each task with its target village.
- Track resources independently for each village.
- Navigate to the appropriate village when a scheduled task needs attention.

### 3. Task Priority

Two priority approaches are supported:
------------------------------------------------------



**Manual Priority**
- Execute tasks according to their manually arranged order.

**Resource Priority**
- Evaluate available resources against task costs.
- Prefer tasks that are currently affordable.
- Avoid mixing resources from different villages.

### 4. Smart Scheduling
- Monitor queued tasks.
- Re-evaluate tasks when resources become available.
- Keep blocked tasks in the queue.
- Separate automatic page refresh from task navigation.

### 5. Refresh Controls
Different refresh behaviors can be configured to control how the scheduler interacts with the game.

The goal is to give players control over automatic refresh and navigation rather than forcing unnecessary page reloads.

### 6. Interface Customization
- Multiple interface themes.
- Adjustable panel width and opacity.
- Draggable interface panel.
- Saved interface position.
- Expandable settings.

### 7. Persistent Storage
Task information and user settings are saved locally so they can remain available between page visits.

---

## Sinix Edition — Development Improvements

This edition has undergone several development iterations focused on improving scheduling logic and usability.

Major development areas include:

- Improved task management and queue organization.
- Multi-village task scheduling.
- Independent resource evaluation for each village.
- Manual and resource-based priority systems.
- Better building and troop-training page detection.
- Improved task waiting and retry behavior.
- Separation of refresh behavior from navigation.
- Interface customization and persistent settings.
- Improved handling of unavailable resources and prerequisites.

---

## Installation

1. Install the Tampermonkey browser extension.
2. Download the `.user.js` script from this repository.
3. Open the downloaded file in your browser.
4. Install the userscript through Tampermonkey.
5. Open Travian and configure your task queue.

---

## Compatibility

- Travian (browser version)
- Tampermonkey
- Chromium-based browsers and compatible browsers supporting Tampermonkey

Compatibility may vary depending on the Travian server interface and game version.

---contact me: Sina.badboy@gmail.com

## Important Notes

- This is an independent community project.
- It is not affiliated with, endorsed by, or officially connected to Travian Games.
- Resource availability and completion-time estimates depend on the information exposed by the game interface.
- Automated interactions should be tested carefully before relying on
