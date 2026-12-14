(() => {
  const generation = Symbol();
  globalThis.__relayTab = generation;
  const gpt = location.hostname === "chatgpt.com",
    sleep = (t) => new Promise((r) => setTimeout(r, t));
  const profile = globalThis.__relaySelectors;
  const site = profile?.answer ? null : globalThis.__relaySite;
  const generic =
    !!profile?.answer || (!gpt && location.hostname !== "chat.deepseek.com");
  const assistantSel =
    profile?.answer ||
    site?.answers ||
    '[data-message-author-role="assistant"],[data-role="assistant"],[data-testid="receive_message"] .flow-markdown-body,[data-testid="receive_message"] .markdown-body';
  const userSel =
    profile?.user ||
    site?.users ||
    '[data-message-author-role="user"],[data-role="user"],[data-testid="send_message"]';
  const doneSel =
    profile?.done ||
    '[data-testid="copy-turn-action-button"],[data-testid*="copy" i],[aria-label*="复制"],[aria-label*="copy" i],[title*="复制"],[title*="copy" i]';
  const sendSel =
    profile?.send ||
    site?.send ||
    '[data-testid="send-button"],[data-testid="chat_input_send_button"],#flow-end-msg-send,button[aria-label="发送"],button[aria-label="Send" i],[role="button"][aria-label="发送"]';
  const send = (m) => chrome.runtime.sendMessage(m);
  const visible = (e) => e && e.getClientRects().length > 0;
  let editorRoot = document;
  const query = (s) =>
    editorRoot === document
      ? [...document.querySelectorAll(s)]
      : [...editorRoot.querySelectorAll(s), ...document.querySelectorAll(s)];
  const find = (s) => query(s).find(visible);
  const answers = () =>
    [
      ...query(
        generic || site
          ? assistantSel
          : gpt
            ? '[data-message-author-role="assistant"]'
            : ".ds-message .ds-markdown",
      ),
    ].filter(
      (e) =>
        visible(e) &&
        !e.closest(".ds-think-content, .ds-think-content-container"),
    );
  let boundPath = location.pathname,
    last = "";
  const textOf = (e) =>
    e instanceof HTMLTextAreaElement ? e.value : e.innerText;
  const draft = (e) =>
    textOf(e)
      .replace(/[\u200b\ufeff]/g, "")
      .trim() || e.querySelector('img,[contenteditable="false"]');
  const composer = globalThis.__relayComposer;
  async function transfer(d) {
    if (location.pathname !== boundPath)
      throw Error("对话页面已切换，请重新配对。");
    // DeepSeek's completion toolbar varies by layout. Ask for a fresh, visible
    // end-of-turn line; never treat a pause in streaming alone as completion.
    const footer =
      site?.id === "deepseek" ? "RELAY-END-" + crypto.randomUUID() : "";
    const outgoing = footer
      ? `${d.prompt}\n\n交接约定：完整回答后，另起一行仅写 ${footer} 作为结束标记。标记不属于回答正文。若正文是文件请求 JSON，标记也放在 JSON 之后的单独一行。`
      : d.prompt;
    const candidate = await composer.wait(
      profile?.editor,
      () => globalThis.__relayTab !== generation,
    );
    if (globalThis.__relayTab !== generation) return;
    if (!candidate.box) throw Error(candidate.error);
    if (
      (await send({ action: "next" })).turn !== d.turn ||
      globalThis.__relayTab !== generation
    )
      return;
    if (location.pathname !== boundPath)
      throw Error("对话页面已切换，请重新配对。");
    const { box, error } = composer.scan(profile?.editor);
    if (!box) throw Error(error);
    if (draft(box))
      throw Error(
        "聊天输入框中已有草稿，未覆盖或发送。请先保留草稿，改用空白聊天框后重试。",
      );
    editorRoot = box.getRootNode();
    const before = answers();
    const userSelector =
      generic || site
        ? userSel
        : gpt
          ? '[data-message-author-role="user"]'
          : ".ds-message";
    const oldUsers = new Set(query(userSelector));
    const oldDone = generic || footer ? new Set(query(doneSel)) : null;
    box.focus();
    if (box instanceof HTMLTextAreaElement) {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      ).set.call(box, outgoing);
      box.dispatchEvent(new Event("input", { bubbles: true }));
      if (site) box.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (
      !(
        site &&
        editorRoot.activeElement === box &&
        document.execCommand("insertText", false, outgoing)
      )
    ) {
      box.textContent = outgoing;
      box.dispatchEvent(
        new InputEvent("input", {
          bubbles: true,
          inputType: "insertText",
          data: outgoing,
        }),
      );
    }
    await sleep(350);
    if (globalThis.__relayTab !== generation) return;
    if (
      location.pathname !== boundPath ||
      !box.isConnected ||
      (textOf(box).trim() !== outgoing.trim() &&
        (box instanceof HTMLTextAreaElement ||
          box.textContent.trim() !== outgoing.trim()))
    )
      throw Error("输入框或任务文字已变化，未发送。请检查原聊天后重试。");
    const btns = [
      ...query(
        generic || site
          ? sendSel
          : gpt
            ? '[data-testid="send-button"]'
            : 'button[aria-label="发送"],button[aria-label="Send"],[role="button"][aria-label="发送"]',
      ),
    ].filter(visible);
    if (
      btns.length > 1 ||
      (btns.length === 0 && (generic || gpt) && !site) ||
      btns[0]?.disabled ||
      btns[0]?.getAttribute("aria-disabled") === "true"
    )
      throw Error(
        "未找到唯一可用的发送按钮，未发送。请核对输入框中的任务草稿，并在标签页选择器中标定控件。",
      );
    const valid = await send({
      action: "claim",
      turn: d.turn,
      reportsProgress: true,
    });
    if (!valid.ok || globalThis.__relayTab !== generation)
      throw Error(valid.error || "任务已停止。");
    if (
      location.pathname !== boundPath ||
      !box.isConnected ||
      composer.scan(profile?.editor).box !== box
    )
      throw Error("发送前聊天页已变化，未发送。");
    const btn = btns[0];
    if (btn && !btn.disabled) btn.click();
    else if (site || (!generic && !gpt))
      box.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          keyCode: 13,
          which: 13,
          bubbles: true,
          cancelable: true,
        }),
      );
    else throw Error("未找到发送按钮，未发送。");
    const dispatched = Date.now();
    const norm = (s) =>
      s
        .replace(/[\u200b\ufeff]/g, "")
        .replace(/\s+/g, " ")
        .trim();
    const expected = norm(outgoing);
    const report = async (phase, extra = {}) => {
      if (valid.reportsProgress)
        await send({ action: "progress", turn: d.turn, phase, ...extra }).catch(
          () => {},
        );
    };
    let postedAt = 0,
      observedBusy = false;
    let text = "",
      since = 0,
      started = false,
      chatPath = boundPath;
    for (let i = 0; Date.now() - dispatched < 300_000; i++) {
      await sleep(1000);
      if (globalThis.__relayTab !== generation) return;
      if (Date.now() - dispatched >= 300_000) break;
      if (i % 4 === 0 && (await send({ action: "next" })).turn !== d.turn)
        throw Error("轮次已变化。");
      if (location.pathname !== chatPath) {
        if (started || !["/", "/a/chat", "/chat", "/chat/"].includes(chatPath))
          throw Error("页面在生成期间被切换，未回传。");
        chatPath = location.pathname;
      }
      let user;
      for (const candidate of query(userSelector).reverse()) {
        if (
          oldUsers.has(candidate) ||
          !visible(candidate) ||
          candidate.closest(assistantSel)
        )
          continue;
        user =
          norm(candidate.innerText) === expected
            ? candidate
            : [...candidate.children].find(
                (n) =>
                  n instanceof HTMLElement &&
                  visible(n) &&
                  !n.matches('button,[role="button"]') &&
                  norm(n.innerText) === expected,
              );
        if (user) break;
      }
      if (user && !postedAt) {
        postedAt = Date.now();
        await report("posted");
      }
      if (!postedAt && Date.now() - dispatched >= 45_000)
        throw Error(
          "未确认网页显示了本轮提问，已停止交接。请检查任务是否还在原聊天输入框中，不要重复发送。",
        );
      if (postedAt && !started && Date.now() - postedAt >= 90_000)
        throw Error(
          "已确认本轮提问，但未识别到对应的新回答。请检查原聊天，未自动重发。",
        );
      const busy = find(
        '[data-testid="stop-button"],[data-testid="chat_input_stop_button"],button[aria-label*="stop" i],button[aria-label*="停止"],[role="button"][aria-label*="停止"]',
      );
      if (user && busy && site && !find(sendSel)) observedBusy = true;
      const blocks = answers();
      const el = blocks.at(-1);
      if (!el || before.includes(el)) continue;
      if (
        !user ||
        user.contains(el) ||
        user.getRootNode() !== el.getRootNode() ||
        !(user.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)
      )
        continue;
      let str = el.innerText.trim();
      if (footer) {
        const container = el.closest(
          '.ds-message,article,[data-message-author-role="assistant"]',
        );
        if (container && !container.contains(user)) {
          const parts = blocks.filter(
            (n) =>
              container.contains(n) &&
              !before.includes(n) &&
              user.compareDocumentPosition(n) &
                Node.DOCUMENT_POSITION_FOLLOWING,
          );
          str = parts
            .filter(
              (n) => !parts.some((other) => other !== n && other.contains(n)),
            )
            .map((n) => n.innerText.trim())
            .filter(Boolean)
            .join("\n\n");
        }
      }
      const lastBreak = str.lastIndexOf("\n");
      const lastLine = str.slice(lastBreak + 1).trim();
      const marked = !!footer && lastLine === footer;
      const body =
        footer &&
        lastLine.startsWith("RELAY-END-") &&
        footer.startsWith(lastLine)
          ? lastBreak < 0
            ? ""
            : str.slice(0, lastBreak).trimEnd()
          : str;
      if (!body) continue;
      started = true;
      if (str !== text) {
        text = str;
        since = Date.now();
        await report("streaming", {
          preview: body.slice(-2000),
          chars: body.length,
        });
        continue;
      }
      const turn =
        el.closest('article,[data-testid^="conversation-turn-"],.ds-message') ||
        el.parentElement;
      const copy =
        '[aria-label*="复制"],[aria-label*="Copy"],[title*="复制"],[title*="Copy"]';
      let finished = gpt
        ? turn?.querySelector('[data-testid="copy-turn-action-button"]')
        : turn?.querySelector(copy) ||
          turn?.nextElementSibling?.querySelector(copy);
      if (generic || footer) {
        finished = false;
        // Completion must belong to the new answer, not an older turn's toolbar.
        let scope = el;
        for (
          let depth = 0;
          scope && depth < 5 && !scope.matches('body,html,main,[role="main"]');
          depth++, scope = scope.parentElement
        ) {
          if (
            scope.contains(user) &&
            scope.querySelectorAll(assistantSel).length !== 1
          )
            break;
          if (
            !scope.closest('[aria-busy="true"]') &&
            [...scope.querySelectorAll(doneSel)].some(
              (n) =>
                !oldDone.has(n) &&
                !el.contains(n) &&
                !n.closest('pre,code,[class*="code-block"]') &&
                visible(n) &&
                !n.disabled &&
                n.getAttribute("aria-disabled") !== "true",
            )
          ) {
            finished = true;
            break;
          }
        }
      }
      const restoredSend = site && observedBusy && find(sendSel);
      if (
        !busy &&
        !el.closest('[aria-busy="true"]') &&
        (marked || finished || restoredSend) &&
        Date.now() - since > 3000
      ) {
        boundPath = chatPath;
        const result = await send({
          action: "reply",
          turn: d.turn,
          text: body,
        });
        if (result.error) throw Error(result.error);
        return;
      }
    }
    throw Error("无法确认网页已完成回答，未回传不完整文本。请检查原对话。");
  }
  async function tick() {
    if (globalThis.__relayTab !== generation) return;
    try {
      const d = await send({ action: "next" });
      if (d.turn && d.turn !== last) {
        last = d.turn;
        try {
          await transfer(d);
        } catch (e) {
          await send({ action: "fault", turn: d.turn, text: e.message });
        }
      }
    } catch {}
    setTimeout(tick, 2200);
  }
  tick();
})();
