import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "playwright-core";

test("once calibrated, an unfamiliar chat sends and returns only a new completed answer", async (t) => {
  const b = await chromium.launch({
    executablePath: process.env.CHROME_BIN || "/usr/bin/chromium",
    args: ["--no-sandbox"],
  });
  t.after(() => b.close());
  const p = await b.newPage();
  await p.route("https://chat.example/**", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: `<style>button,textarea{display:block;min-width:60px;min-height:24px}</style><section><div class="question">old question</div><article><p class="answer">private earlier reply</p><button class="end">OK</button></article></section><textarea id="custom"></textarea><button id="publish">Go</button>`,
    }),
  );
  await p.goto("https://chat.example/conversation/1");
  await p.addScriptTag({ path: "extension/composer.js" });
  const code = await fs.readFile("extension/calibrate.js", "utf8");
  const selections = p.evaluate(code);
  const session = await p.context().newCDPSession(p);
  // Interact with the extension's closed shadow root via actual pointer events.
  async function confirm() {
    const { root } = await session.send("DOM.getDocument", {
      depth: -1,
      pierce: true,
    });
    const nodes = [root];
    let match;
    for (const n of nodes) {
      if (n.nodeName === "BUTTON" && n.attributes?.includes("yes")) {
        match = n;
        break;
      }
      nodes.push(...(n.children || []), ...(n.shadowRoots || []));
    }
    assert.ok(match);
    assert.ok(!match.attributes.includes("disabled"));
    const { model } = await session.send("DOM.getBoxModel", {
      nodeId: match.nodeId,
    });
    await p.mouse.click(
      (model.border[0] + model.border[4]) / 2,
      (model.border[1] + model.border[5]) / 2,
    );
  }
  await p.waitForFunction(
    () => typeof window.__relayCancelPicker === "function",
  );
  for (const sel of ["#custom", "#publish", ".question", ".answer", ".end"]) {
    await p.locator(sel).click({ position: { x: 4, y: 4 } });
    await confirm();
  }
  const profile = await selections;
  assert.deepEqual(Object.keys(profile), [
    "editor",
    "send",
    "user",
    "answer",
    "done",
  ]);
  assert.doesNotMatch(JSON.stringify(profile), /old question|private earlier/);
  await p.evaluate(() => {
    window.__relayEditorOnly = true;
    const wrapper = document.createElement("div"),
      box = document.querySelector("#custom");
    box.before(wrapper);
    wrapper.append(box);
    wrapper.insertAdjacentHTML(
      "afterbegin",
      '<span id="placeholder">type here</span>',
    );
  });
  const editorOnly = p.evaluate(code);
  await p.waitForFunction(
    () => typeof window.__relayCancelPicker === "function",
  );
  await p.locator("#placeholder").click();
  await confirm();
  assert.deepEqual(await editorOnly, { editor: "#custom" });
  await p.evaluate((profile) => {
    window.__relaySelectors = profile;
    window.calls = [];
    window.chrome = {
      runtime: {
        sendMessage: async (m) => {
          window.calls.push(m);
          return m.action === "next"
            ? { turn: "1", prompt: "new custom task" }
            : { ok: true };
        },
      },
    };
    document.querySelector("#publish").onclick = () => {
      const row = document.createElement("section");
      row.innerHTML =
        '<div class="question"></div><article><p class="answer">streaming</p></article>';
      row.querySelector("div").textContent =
        document.querySelector("textarea").value;
      document.body.append(row);
      setTimeout(() => {
        row.querySelector("p").textContent = "completed custom reply";
        row
          .querySelector("article")
          .insertAdjacentHTML("beforeend", '<button class="end">OK</button>');
      }, 1200);
    };
  }, profile);
  await p.addScriptTag({ path: "extension/page.js" });
  await p.waitForFunction(
    () => window.calls.some((c) => c.action === "reply"),
    {},
    { timeout: 15000 },
  );
  assert.deepEqual(
    await p.evaluate(() => window.calls.filter((c) => c.action === "reply")),
    [{ action: "reply", turn: "1", text: "completed custom reply" }],
  );
});
