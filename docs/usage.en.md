[한국어](usage.md) | **English** · [Home](../README.en.md)

# User guide

[First launch](#first-launch) · [Shortcuts](#shortcuts) · [Launch several](#launch-several) · [Side list](#side-list) · [Terminal look](#terminal-look) · [Continue from anywhere](#continue-from-anywhere) · [Language and theme](#language-and-theme) · [Updates](#updates) · [Troubleshooting](#troubleshooting) · [For developers](#for-developers)

## First launch

The welcome screen appears once. You can change everything later in Settings.

**Project folders**

If you have used Claude Code before, the launcher lists those folders first. Check the ones you want and add any that are missing.

| Choose | When |
|---|---|
| `Projects in subfolders` | You keep several projects in one folder |
| `Single project` | That folder is the project |

**Customize the terminal**

The terminal is the window where Claude Code runs. If checked, the launcher adds colors, a background image and a font to Windows Terminal. If not, your terminal settings are left alone.

## Shortcuts

| Press | What it does |
|---|---|
| Double-click a card, `Enter` | Launch, or go to its tab if it is already running |
| `Ctrl+Enter` | Launch another session |
| `↑` `↓` `←` `→` | Move between cards |
| `Ctrl+F` | Search |
| `F2` | Rename |
| `F5`, `Ctrl+R` | Refresh the list |
| `Esc` | Clear the search, close Settings |
| `☆` | Favorite |

Closing the window keeps the launcher in the system tray. To exit, right-click the tray icon and choose `Quit`.

## Launch several

Check several projects and launch them together. If nothing is running, such as after a restart, the projects you had open last time are already checked.

## Side list

A vertical list that docks next to your terminal or the launcher and moves with it.

- **Running:** click to go to that tab.
- **Quick launch:** starred and recent projects. Click `Launch` or double-click.
- **Star:** hover to the left of a name and click ☆.
- **Collapse to strip:** shrinks the list when space is tight. Each cell shows a two-letter short name; hover to see the full one.

| Strip color | Meaning |
|---|---|
| Faint green | On |
| Solid green | Working |
| Yellow with `!` | Waiting for your answer |

## Terminal look

Change the theme, font, font size, padding, opacity and background image under `Settings → Terminal look`. This applies to Windows Terminal only.

- Tab colors match your launcher groups. Projects without a group each get their own color.
- The tab bar color and tab width also apply to your other terminal windows.
- Your original settings are kept in the terminal settings folder as `settings.before-launcher.json`.

Six fonts are included and install when you pick them. Most are designed for Korean and English.

## Continue from anywhere

Turn on the remote option in Settings to start Claude Code Remote Control with every project you launch, so you can continue from your phone or another computer. Projects that are already running are not affected.

## Language and theme

- **Language:** at the top of Settings. It follows your Windows language at first.
- **Light or dark:** `Settings → Launcher appearance`.

Available in English, 한국어, 日本語, 简体中文, 繁體中文, Español, Français, Deutsch, Português (Brasil) and Русский. Translations other than Korean are AI-made and have not been checked by native speakers. Please [report](https://github.com/likyu-room/claude-launcher/issues) anything that sounds off.

## Updates

The launcher checks for a new version at startup and every hour, and downloads it in the background. When it is ready, an **Apply** button appears at the top. Otherwise it is applied when you quit. Running sessions and settings are not affected.

To check yourself, click the version number at the top right of Settings.

## Troubleshooting

| Problem | Try this |
|---|---|
| "Windows protected your PC" appears | `More info` → `Run anyway` |
| No projects are shown | Check that the project folders in Settings exist on this PC |
| The terminal doesn't open | Choose a different terminal in Settings |
| `claude` is not found | Install [Claude Code](https://code.claude.com/docs) |
| "Running scripts is disabled on this system" | Reinstall Claude Code with the official installer, or switch the terminal to `Command Prompt` in Settings |
| You want your old terminal look back | Choose `No theme` under `Terminal look`, **before** uninstalling the launcher |
| The launcher window doesn't appear | [Report it](https://github.com/likyu-room/claude-launcher/issues) and include `launcher-error.log` from the `%APPDATA%\claude-project-launcher` folder. Remove personal details such as names and folder paths first |

Settings are stored in `%APPDATA%\claude-project-launcher` and stay after uninstalling. To start over, quit the launcher and delete that folder.

## For developers

```powershell
npm install
npm start         # run
npm run dist      # build the installer into dist\
```

Translations are in `locales`, terminal themes in `looks/themes.json`, and UI rules in [DESIGN.md](../DESIGN.md) (Korean).
