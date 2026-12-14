import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fixture, until } from "./support.mjs";

test("Windows folder picker switches drives, enters a Unicode directory and accepts the system choice", async (t) => {
  const f = await fixture(t),
    drives = ["C:\\", "D:\\"];
  const b = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => b.close());
  const page = await b.newPage({ viewport: { width: 390, height: 844 } }),
    visited = [];
  const btn = (name) => page.getByRole("button", { name, exact: true });
  await page.route("**/api/folders", (route) => {
    const raw = route.request().postDataJSON().cwd,
      cwd = raw === f.tmp ? "C:\\work" : raw;
    visited.push(cwd);
    return route.fulfill({
      json: {
        cwd,
        parent: path.win32.dirname(cwd),
        selectable: cwd.length > 3,
        drives,
        separator: "\\",
        folders: cwd === drives[1] ? ["团队 项目"] : [],
        next: null,
      },
    });
  });
  await page.route("**/api/pick-folder", (route) =>
    route.fulfill({ json: { cwd: "D:\\本机选择" } }),
  );
  await page.goto(f.base);
  await btn("选择工作文件夹").click();
  await page.getByLabel("驱动器").selectOption("D:\\");
  assert.equal(await btn("使用此文件夹").isDisabled(), true);
  await btn("团队 项目").click();
  await page.waitForFunction(
    () => document.querySelector("#folder-location")?.value === "D:\\团队 项目",
  );
  await btn("系统文件夹选择器").click();
  await page.waitForFunction(
    () => document.querySelector("#folder-location")?.value === "D:\\本机选择",
  );
  assert.deepEqual(visited, [
    "C:\\work",
    "D:\\",
    "D:\\团队 项目",
    "D:\\本机选择",
  ]);
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
});

test("folder picker lists directories only, keeps empty directories and rejects file paths", async (t) => {
  const f = await fixture(t);
  const empty = path.join(f.tmp, "空目录");
  fs.mkdirSync(empty);
  const file = path.join(f.tmp, "单个文件.txt");
  fs.writeFileSync(file, "test");
  const d = await f.post("folders", { cwd: f.tmp });
  assert.deepEqual(d.folders, ["空目录"]);
  assert.equal(d.selectable, true);
  assert.deepEqual((await f.post("folders", { cwd: empty })).folders, []);
  await assert.rejects(
    () => f.post("folders", { cwd: file }),
    /不是可访问的目录/,
  );
  await assert.rejects(
    () => f.post("project", { cwd: file }),
    /不是可访问的目录/,
  );
  await assert.rejects(
    () => f.post("folders", { cwd: path.join(f.tmp, ".state") }),
    /403/,
  );
});

test("composer selects an empty local work folder without file upload and runs the draft in that folder", async (t) => {
  const f = await fixture(t),
    target = path.join(f.tmp, "空工作夹");
  fs.mkdirSync(target);
  fs.writeFileSync(path.join(f.tmp, "note.txt"), "original");
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const btn = (name) => page.getByRole("button", { name, exact: true });
  let fileDialogs = 0;
  page.on("filechooser", () => fileDialogs++);
  await page.goto(f.base + "/?legacy=1");
  const task = page.getByRole("textbox", { name: "共享任务" });
  const draft = "在所选空目录生成交接笔记";
  await task.fill(draft);
  await btn("选择工作文件夹").click();
  await btn("空工作夹").click();
  await page.getByText("没有子文件夹", { exact: true }).waitFor();
  await btn("取消").click();
  assert.equal(await page.getByLabel("当前工作文件夹").textContent(), f.tmp);
  await btn("选择工作文件夹").click();
  await btn("空工作夹").click();
  await page.getByText("没有子文件夹", { exact: true }).waitFor();
  await btn("使用此文件夹").click();
  await page.getByText(target, { exact: true }).waitFor();
  assert.equal(await task.inputValue(), draft);
  assert.equal(fileDialogs, 0);
  await page.getByLabel("项目文件权限").selectOption("review");
  await page.getByLabel("仅自动对话").uncheck();
  await btn("开始协作").click();
  await btn("交接任务").click();
  assert.match(
    await page.getByLabel("发给 Codex 的任务").inputValue(),
    new RegExp(`项目目录：${target}\\n`),
  );
  await page.getByPlaceholder("粘贴原软件的完整回答…").fill(
    JSON.stringify({
      relay_file: {
        op: "create",
        path: "note.txt",
        content: "new workspace",
      },
    }),
  );
  await btn("提交并交接").click();
  await btn("批准并应用").click();
  await until(() => fs.existsSync(path.join(target, "note.txt")));
  assert.equal(
    fs.readFileSync(path.join(target, "note.txt"), "utf8"),
    "new workspace",
  );
  assert.equal(
    fs.readFileSync(path.join(f.tmp, "note.txt"), "utf8"),
    "original",
  );
  assert.equal((await f.state()).runs.length, 0);
  await page.reload();
  await page.getByText(target, { exact: true }).waitFor();
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
    true,
  );
});
