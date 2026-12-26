#!/usr/bin/env node
// Builds a "Projects" folder in the Windows Terminal new-tab menu from
// projects.json: one profile per project, and one per subfolder for
// "subfolders" entries. Safe to run repeatedly; see README.md.
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { parseArgs } = require("node:util");
const jsonc = require("jsonc-parser");

const REFRESH_ID = "User.WtProjects.Refresh";
const SKIPPED_DIR = /^[._]/;

const { values: args } = parseArgs({
  options: { config: { type: "string" }, "dry-run": { type: "boolean" } },
});
const CONFIG = path.resolve(args.config || path.join(__dirname, "projects.json"));
const HERE = path.dirname(CONFIG);
// Profiles made by the last run, so a rerun replaces them and never touches others.
const STATE = path.join(HERE, "owned-profiles.json");

const expand = (p) => p.replace(/%([^%]+)%/g, (m, v) => process.env[v] ?? m);
const winPath = (p) => p.replace(/\//g, "\\");

function settingsPath() {
  if (process.env.WT_SETTINGS) return process.env.WT_SETTINGS;
  const local = process.env.LOCALAPPDATA || "";
  const found = [
    "Packages/Microsoft.WindowsTerminal_8wekyb3d8bbwe/LocalState",
    "Packages/Microsoft.WindowsTerminalPreview_8wekyb3d8bbwe/LocalState",
    "Microsoft/Windows Terminal",
  ].map((d) => path.join(local, d, "settings.json")).find((f) => fs.existsSync(f));
  if (!found) throw new Error("Windows Terminal settings.json not found; set WT_SETTINGS to its path.");
  return found;
}

const config = JSON.parse(fs.readFileSync(CONFIG, "utf8"));
const SETTINGS = settingsPath();
const text = fs.readFileSync(SETTINGS, "utf8");
const settings = jsonc.parse(text, [], { allowTrailingComma: true });

// PSReadLine raises PowerShell.OnIdle once the prompt waits for input; inserting
// there types the command without running it. A tab opened from a submenu can
// leave keyboard focus on a tab header, so Enter switches tabs; focus-pane puts
// it back. It targets pane 0, so an Alt+Click split focuses the first pane.
const shell = config.shell || "%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
const insert = config.command
  ? `; [Microsoft.PowerShell.PSConsoleReadLine]::Insert('${config.command.replace(/'/g, "''")}')`
  : "";
const commandline = `${shell} -NoExit -Command "$null = Register-EngineEvent -SourceIdentifier ` +
  `PowerShell.OnIdle -MaxTriggerCount 1 -Action { wt.exe -w 0 focus-pane -t 0${insert} }"`;

function guidFor(name, dir) {
  const h = crypto.createHash("sha1").update(`wt-projects\0${name}\0${dir.toLowerCase()}`).digest("hex");
  return `{${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}}`;
}

// An icon is an image path, relative to projects.json or absolute, or a single
// Segoe Fluent Icons glyph such as "\uE8B7", which is passed through as is.
const iconValue = (icon) => (icon && icon.length > 1 ? path.resolve(HERE, winPath(expand(icon))) : icon);

const made = [];
const missing = [];

// A UEFN project names its icon in the "keyArt" field of its .uefnproject file.
function uefnKeyArt(dir) {
  try {
    const file = fs.readdirSync(dir).find((f) => f.endsWith(".uefnproject"));
    const art = file && JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")).keyArt;
    const full = art && path.join(dir, art);
    return full && fs.existsSync(full) ? full : null;
  } catch { return null; }
}

// Icon order: the entry's own, an icon.png in the project folder, UEFN key art,
// then the enclosing folder's. A folder that does not exist gets no profile.
function profileEntry(name, dir, ownIcon, inherited) {
  const startingDirectory = winPath(dir);
  const full = expand(startingDirectory);
  if (!fs.existsSync(full)) return missing.push(`${name}: ${full}`), null;
  const guid = guidFor(name, startingDirectory);
  const local = path.join(full, "icon.png");
  const icon = iconValue(ownIcon) || (fs.existsSync(local) ? local : uefnKeyArt(full) || iconValue(inherited));
  made.push({
    guid, name, commandline, startingDirectory, ...(icon && { icon }),
    tabTitle: name, suppressApplicationTitle: true, hidden: false,
  });
  return { type: "profile", profile: guid };
}

// Drops separators at either end or next to another one, so a menu whose
// projects are missing shows no stray lines.
function tidy(entries) {
  return entries.filter((e, i, a) =>
    e.type !== "separator" || (a.slice(0, i).some((x) => x.type !== "separator") &&
      a[i + 1] && a[i + 1].type !== "separator"));
}

const label = (e) => e.name || made.find((m) => m.guid === e.profile).name;
const byLabel = (a, b) => label(a).localeCompare(label(b), undefined, { sensitivity: "base", numeric: true });

// Sorts each run between separators, so an entry pinned above a separator stays on top.
function sortGroups(entries) {
  const out = [];
  let group = [];
  for (const e of [...entries, null]) {
    if (e && e.type !== "separator") { group.push(e); continue; }
    out.push(...group.sort(byLabel), ...(e ? [e] : []));
    group = [];
  }
  return out;
}

function build(entries, inherited) {
  const out = [];
  for (const e of entries) {
    if (e.separator) out.push({ type: "separator" });
    else if (e.folder) {
      const icon = iconValue(e.icon);
      const sub = build(e.entries, e.icon || inherited);
      if (sub.length) out.push({ type: "folder", name: e.folder, ...(icon && { icon }), entries: sub });
    } else if (e.subfolders) {
      const root = expand(e.subfolders);
      if (!fs.existsSync(root)) { missing.push(`${e.subfolders}/*: ${root}`); continue; }
      const skip = new Set((e.exclude || []).map((x) => x.toLowerCase()));
      for (const d of fs.readdirSync(root, { withFileTypes: true })) {
        if (!d.isDirectory() || SKIPPED_DIR.test(d.name) || skip.has(d.name.toLowerCase())) continue;
        const name = (e.prefix || "") + ((e.names || {})[d.name] || d.name);
        const own = e.icons?.replaceAll("*", d.name);
        const ownIcon = own && fs.existsSync(iconValue(own)) ? own : null;
        out.push(profileEntry(name, `${e.subfolders}/${d.name}`, ownIcon, e.icon || inherited));
      }
    } else out.push(profileEntry(e.name, e.path, e.icon, inherited));
  }
  return sortGroups(tidy(out.filter(Boolean)));
}

const menuName = config.menuName || "Projects";
const menu = {
  type: "folder", name: menuName, ...(config.menuIcon && { icon: iconValue(config.menuIcon) }),
  entries: [...build(config.menu || [], config.defaultIcon), { type: "separator" }, { type: "action", id: REFRESH_ID }],
};

let owned = new Set();
try { owned = new Set(JSON.parse(fs.readFileSync(STATE, "utf8"))); } catch {}
const madeIds = new Set(made.map((m) => m.guid));
const profiles = settings.profiles?.list || [];
const otherMenu = (settings.newTabMenu || [{ type: "remainingProfiles" }])
  .filter((e) => !(e.type === "folder" && e.name === menuName));
const refreshCmd = [process.execPath, __filename, ...(args.config ? ["--config", CONFIG] : [])]
  .map((a) => `"${a}"`).join(" ");
const actions = (settings.actions || []).filter((a) => a.id !== REFRESH_ID).concat({
  id: REFRESH_ID,
  name: "Refresh project list",
  icon: "\uE72C",
  command: { action: "newTab", commandline: refreshCmd, tabTitle: "Refreshing projects" },
});

if (args["dry-run"]) {
  const byGuid = Object.fromEntries(made.map((m) => [m.guid, m]));
  const show = (es, ind) => es.forEach((e) => {
    console.log(ind + (e.type === "profile" ? `${byGuid[e.profile].name}  ${byGuid[e.profile].startingDirectory}`
      : e.type === "folder" ? `[${e.name}]` : e.type === "separator" ? "---" : e.id));
    if (e.entries) show(e.entries, ind + "  ");
  });
  show([menu], "");
} else {
  // Edits only these three arrays, so comments and formatting elsewhere survive.
  const fmt = { formattingOptions: { insertSpaces: true, tabSize: 4, eol: "\n" } };
  let out = text;
  for (const [key, value] of [
    [["profiles", "list"], profiles.filter((p) => !owned.has(p.guid) && !madeIds.has(p.guid)).concat(made)],
    [["newTabMenu"], [menu, ...otherMenu]],
    [["actions"], actions],
  ]) out = jsonc.applyEdits(out, jsonc.modify(out, key, value, fmt));
  if (out !== text) {
    fs.writeFileSync(`${SETTINGS}.bak`, text);
    fs.writeFileSync(SETTINGS, out);
  }
  fs.writeFileSync(STATE, JSON.stringify([...madeIds], null, 2) + "\n");
}

console.log(`${menuName} menu: ${made.length} profiles.`);
// A nonzero exit keeps the "Refresh project list" tab open, so the list is seen.
if (missing.length) {
  console.log(`Skipped, folder not found:\n  ${missing.join("\n  ")}`);
  process.exitCode = 1;
}
