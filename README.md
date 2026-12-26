# wt-projects

Project tabs for Windows Terminal. One JSON file lists your project folders; `sync.js` turns it into a nested "Projects" folder in the new-tab menu. Each entry opens a tab in its folder, with a fixed tab title, an icon, and a command typed at the prompt but not run.

- Folders nest as deep as you like.
- A `subfolders` entry gets one tab per subfolder, so a new project appears on the next refresh.
- Icons come from the config, an `icon.png` in the project folder, a UEFN project's key art, or the enclosing folder.
- A project whose folder is missing is skipped and reported, so one config works on several machines.
- Entries are sorted by name within each group between separators.
- "Refresh project list" at the bottom of the menu runs the sync again.

## Requirements

Windows Terminal (tested with 1.25), Node.js 22 or later, and Windows PowerShell 5.1 (the default shell; set `shell` to use another PowerShell with PSReadLine).

## Install

```powershell
git clone https://github.com/abdelrahman-mohammad/wt-projects "$env:USERPROFILE\.config\wt-projects"
cd "$env:USERPROFILE\.config\wt-projects"
npm ci
copy projects.example.json projects.json   # then edit it
node sync.js --dry-run                     # print the menu, write nothing
node sync.js
```

Terminal reloads its settings by itself. Update with `git pull`, then use "Refresh project list".

## Config

`projects.json` sits beside `sync.js`, or anywhere with `--config <file>`. Paths take `/` or `\` and `%VARIABLES%`. A relative icon path is relative to the config file.

| Key | Meaning |
| --- | --- |
| `command` | Typed at the prompt of each tab, not run. Optional. |
| `shell` | The shell to start. Default: Windows PowerShell. |
| `menuName` | The folder name in the new-tab menu. Default: `Projects`. |
| `menuIcon`, `defaultIcon` | Icon of the menu folder, and of a project with no other icon. |
| `menu` | A list of entries, below. |

| Entry | Meaning |
| --- | --- |
| `{ "name", "path", "icon"? }` | One project. |
| `{ "folder", "icon"?, "entries" }` | A submenu. Its icon is the default for the projects in it. An empty submenu is left out. |
| `{ "subfolders", "exclude"?, "names"?, "prefix"?, "icon"?, "icons"? }` | One project per subfolder. Folders that start with `.` or `_` are skipped. `names` maps a folder name to a display name; `prefix` goes before every name. `icons` is an image path where `*` stands for the folder name, such as `"icons/game-*.png"`; a folder with no such image gets its usual icon. |
| `{ "separator": true }` | A line. Sorting does not move entries across it, so an entry above it stays on top. |

An icon is an image file (`.png`, `.ico`, `.jpg`) or one character of the Segoe Fluent Icons font, such as `"\uE8B7"`.

## How it works

`sync.js` writes three arrays in Terminal's `settings.json`: the profiles, the new-tab menu and the refresh action. Comments and settings elsewhere in the file are kept, and the file before the change is saved as `settings.json.bak`. It replaces only the profiles it made on the last run, listed in `owned-profiles.json`; your own profiles are never touched. A profile's GUID comes from its name and folder, so it stays the same across runs and machines.

Each tab starts PowerShell with a one-time `PowerShell.OnIdle` handler. When the prompt is ready, it calls `wt.exe -w 0 focus-pane -t 0`, because a tab opened from a submenu can leave keyboard focus on a tab header, and then types `command` with PSReadLine.

The sync exits with code 1 when a folder is missing, so the refresh tab stays open to show the list.

## Limits

- Alt+Click on a project, to open it as a split pane, focuses the first pane instead of the new one.
- The menu must live in `settings.json`: Terminal's JSON fragments can add profiles but not a new-tab menu.

## License

[MIT](LICENSE)
