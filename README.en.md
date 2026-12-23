<div align="center">

<img src="docs/icon.png" width="96" alt="">

# Claude Launcher

**Many projects, one double-click to start Claude Code.**<br>A Windows launcher that lets you pick a card instead of hunting for folders and typing commands.

[![Version](https://img.shields.io/github/v/release/likyu-room/claude-launcher?label=version&color=d97757)](https://github.com/likyu-room/claude-launcher/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/likyu-room/claude-launcher/total?label=downloads&color=3b82f6)](https://github.com/likyu-room/claude-launcher/releases)
[![Star](https://img.shields.io/github/stars/likyu-room/claude-launcher?label=Star&color=eab308)](https://github.com/likyu-room/claude-launcher)
[![License](https://img.shields.io/github/license/likyu-room/claude-launcher?color=64748b)](LICENSE)

**[⬇ Download the installer](https://github.com/likyu-room/claude-launcher/releases/latest)** · [한국어](README.md)

<img src="docs/main.en.png" alt="Launcher showing projects as cards in groups, with running and waiting sessions marked, next to the side list">

</div>

## Why you might like it

- **See everything at a glance.** Each card shows whether a session is running, working, or **waiting for your answer**.
- **One terminal window.** Projects open as named, colored tabs in a single Windows Terminal window. Click a card to jump to its tab.
- **Pick up where you left off.** After a reboot, the projects you had open last time are already checked and ready to launch together.
- **A side list that follows you.** It docks next to your terminal and moves with it. Fold it into a thin strip when space is tight.
- **Continue from anywhere.** Turn on one setting and every session starts with Claude Code Remote Control.
- **Easy on the eyes.** Light and dark themes, three terminal looks, and six bundled monospace fonts.

<img src="docs/terminal.en.png" alt="Terminal with a colored tab per project and the thin side strip docked next to it">

<sub>Projects and conversations in the screenshots are made-up examples.</sub>

## Get started

1. Install [Claude Code](https://code.claude.com/docs) first. Windows Terminal is recommended.
2. Download and run **[`ClaudeLauncher-Setup-<version>.exe`](https://github.com/likyu-room/claude-launcher/releases/latest)**. No admin rights needed.
3. Choose your project folders on the first screen, then double-click a card.

> The installer is not code-signed, so Windows may show "Windows protected your PC". Choose `More info → Run anyway`.

**If it helps you, please give it a ⭐ Star.** Found a problem? [Open an issue](https://github.com/likyu-room/claude-launcher/issues).

## Languages

English, 한국어, 日本語, 简体中文, 繁體中文, Español, Français, Deutsch, Português (Brasil), Русский.

The launcher follows your Windows language. Change it any time under `Settings → Language`. Translations other than Korean are AI-made and have not been checked by native speakers, so corrections are welcome: edit a file in [`locales`](locales) or [open an issue](https://github.com/likyu-room/claude-launcher/issues).

## Privacy

The launcher runs on your PC. It only goes online to check GitHub for a new version, and never sends your projects or settings.

## Build it yourself

```powershell
npm install
npm start         # run
npm run dist      # build the installer into dist\
```

---

A personal project, not an official Anthropic product. Code is under the [MIT License](LICENSE); bundled fonts keep their own licenses in `fonts/licenses`. The three background images in `looks` were made with an AI image generator for this launcher.
