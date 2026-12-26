const { test } = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const jsonc = require("jsonc-parser");

const SCRIPT = path.join(__dirname, "..", "sync.js");

const SETTINGS = `{
    // kept: a comment outside the arrays the tool edits
    "theme": "dark",
    "profiles": { "list": [ { "guid": "{00000000-0000-0000-0000-000000000001}", "name": "Mine" } ] },
    "newTabMenu": [ { "type": "remainingProfiles" } ],
    "actions": [ { "id": "User.Mine", "command": "closePane" } ],
}
`;

/** A temp folder with projects, a config and a settings.json; remove it with cleanup(). */
function sandbox(menu, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "wt-projects-test-"));
  for (const d of ["alpha", "group/web", "group/zeta", "group/_backup", "group/.git"]) {
    fs.mkdirSync(path.join(dir, d), { recursive: true });
  }
  const config = path.join(dir, "projects.json");
  const settings = path.join(dir, "settings.json");
  const write = (m) => fs.writeFileSync(config, JSON.stringify({ command: "echo it's", menu: m, ...extra }));
  write(menu);
  fs.writeFileSync(settings, SETTINGS);
  const run = (...flags) => spawnSync(process.execPath, [SCRIPT, "--config", config, ...flags], {
    env: { ...process.env, WT_SETTINGS: settings }, encoding: "utf8",
  });
  const read = () => jsonc.parse(fs.readFileSync(settings, "utf8"), [], { allowTrailingComma: true });
  const names = (s, entries) => entries.map((e) =>
    e.type === "profile" ? s.profiles.list.find((p) => p.guid === e.profile).name : e.name || e.type);
  return {
    dir, settings, run, read, names, write,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

const p = (dir, rel) => path.join(dir, rel).replace(/\\/g, "/");

test("builds a sorted, nested menu and keeps the user's own settings", (t) => {
  const box = sandbox([]);
  t.after(box.cleanup);
  box.write([
    { name: "Zulu", path: p(box.dir, "alpha") },
    { folder: "Group", entries: [
      { name: "Group", path: p(box.dir, "group") },
      { separator: true },
      { subfolders: p(box.dir, "group"), prefix: "G ", names: { web: "Website" } },
    ] },
    { name: "Gone", path: p(box.dir, "missing") },
  ]);

  const r = box.run();
  assert.equal(r.status, 1, "a missing folder gives exit 1");
  assert.match(r.stdout, /Skipped, folder not found:\n {2}Gone: /);

  const s = box.read();
  const menu = s.newTabMenu[0];
  assert.deepEqual(box.names(s, menu.entries), ["Group", "Zulu", "separator", "action"]);
  assert.deepEqual(box.names(s, menu.entries[0].entries), ["Group", "separator", "G Website", "G zeta"]);
  assert.deepEqual(s.newTabMenu.slice(1), [{ type: "remainingProfiles" }]);
  assert.equal(s.profiles.list[0].name, "Mine");
  assert.deepEqual(s.actions.map((a) => a.id), ["User.Mine", "User.WtProjects.Refresh"]);
  assert.match(s.profiles.list[1].commandline, /Insert\('echo it''s'\)/);

  const text = fs.readFileSync(box.settings, "utf8");
  assert.match(text, /\/\/ kept: a comment/);
  assert.equal(fs.readFileSync(`${box.settings}.bak`, "utf8"), SETTINGS);
});

test("a rerun changes nothing, and a removed project loses its profile", (t) => {
  const box = sandbox([]);
  t.after(box.cleanup);
  box.write([{ name: "A", path: p(box.dir, "alpha") }, { name: "W", path: p(box.dir, "group/web") }]);
  assert.equal(box.run().status, 0);
  const first = fs.readFileSync(box.settings, "utf8");
  assert.equal(box.run().status, 0);
  assert.equal(fs.readFileSync(box.settings, "utf8"), first);

  box.write([{ name: "A", path: p(box.dir, "alpha") }]);
  assert.equal(box.run().status, 0);
  assert.deepEqual(box.read().profiles.list.map((x) => x.name), ["Mine", "A"]);
});

test("icons gives each subfolder its own image, and skips one that does not exist", (t) => {
  const box = sandbox([]);
  t.after(box.cleanup);
  fs.writeFileSync(path.join(box.dir, "g-web.png"), "");
  box.write([{ subfolders: p(box.dir, "group"), icons: "g-*.png", icon: "\uE8B7" }]);
  assert.equal(box.run().status, 0);
  const icons = Object.fromEntries(box.read().profiles.list.slice(1).map((x) => [x.name, x.icon]));
  assert.deepEqual(icons, { web: path.join(box.dir, "g-web.png"), zeta: "\uE8B7" });
});

test("--dry-run prints the menu and writes nothing", (t) => {
  const box = sandbox([]);
  t.after(box.cleanup);
  box.write([{ name: "A", path: p(box.dir, "alpha") }]);
  const r = box.run("--dry-run");
  assert.equal(r.status, 0);
  assert.match(r.stdout, /\[Projects\]\n {2}A {2}/);
  assert.equal(fs.readFileSync(box.settings, "utf8"), SETTINGS);
  assert.ok(!fs.existsSync(path.join(box.dir, "owned-profiles.json")));
});
