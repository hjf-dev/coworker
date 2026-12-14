(() => {
  if (globalThis.__relayComposer?.revision === 2) return;
  const refs = new Map(),
    keys = new WeakMap();
  const verified = new WeakMap();
  const selector =
    'textarea,[contenteditable=""],[contenteditable="true" i],[contenteditable="plaintext-only" i]';
  const chatHint =
    /发送消息|输入消息|输入问题|发消息|message|prompt|ask\s+(?:a\s+question|deepseek|chatgpt)/i;
  const visible = (e) =>
    e.getClientRects().length > 0 &&
    getComputedStyle(e).visibility === "visible";
  function focusNode() {
    let el = document.activeElement;
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  }
  function diagnostics() {
    const focus = focusNode();
    // Only structural metadata; never read a draft, message, title or URL path.
    const count = (s) =>
      [...document.querySelectorAll(s)].filter(visible).length;
    const boxes = [...document.querySelectorAll("textarea")].filter(visible);
    const inspected = focus?.matches(selector)
      ? focus
      : boxes.length === 1
        ? boxes[0]
        : null;
    const why = inspected && exclusion(inspected);
    return (
      `页面=${document.visibilityState}，焦点=${focus?.localName || "无"}，主页面可见多行框=${boxes.length}，可编辑区=${count('[contenteditable]:not([contenteditable="false"])')}，内嵌页=${count("iframe")}` +
      (why ? `，常规筛选排除原因=${why}` : "")
    );
  }

  function exclusion(e, saved) {
    if (!e.matches(selector) || !visible(e)) return "不是可见编辑控件";
    if (e.closest("[inert]")) return "区域不可交互";
    if (e.closest('[aria-hidden="true"]')) return "无障碍隐藏标记";
    if (e.closest('[role="search"]')) return "位于搜索区域";
    if (e.closest("form")?.querySelector('input[type="password"]'))
      return "同一表单含密码字段";
    for (
      let host = e.getRootNode().host;
      host;
      host = host.getRootNode().host
    ) {
      if (
        !visible(host) ||
        host.closest(
          '[inert],[aria-hidden="true"],[role="search"],[aria-disabled="true"]',
        ) ||
        host.closest("form")?.querySelector('input[type="password"]')
      )
        return "组件所在区域受限";
    }
    const hints = ["placeholder", "data-placeholder", "aria-label", "name"].map(
      (k) => e.getAttribute(k) || "",
    );
    if (
      hints.some((s) =>
        /feedback|反馈|验证码|password|查找|^(?:搜索|search\b)/i.test(s.trim()),
      )
    )
      return "控件标记为搜索、反馈或凭据字段";
    if (
      !saved &&
      !e.matches("#chat-input,#prompt-textarea") &&
      hints.some((s) => /search|搜索/i.test(s)) &&
      !hints.some((s) => chatHint.test(s))
    )
      return "搜索提示";
    return null;
  }

  // Generic container heuristics are not proof that DeepSeek's focused message
  // editor is a search field. Only recover the one real, writable textarea.
  function recoverable(e, confirmFocus) {
    if (
      globalThis.__relaySite?.id !== "deepseek" ||
      location.origin !== "https://chat.deepseek.com" ||
      !/^\/(?:$|(?:a\/)?chat(?:\/|$))/.test(location.pathname)
    )
      return false;
    if (
      !(e instanceof HTMLTextAreaElement) ||
      e.getRootNode() !== document ||
      !e.isConnected ||
      !visible(e) ||
      e.matches(":disabled,[readonly]") ||
      e.closest(
        '[hidden],[inert],[aria-disabled="true"],[aria-readonly="true"]',
      )
    )
      return false;
    if (!verified.has(e) && e !== focusNode()) return false;
    if (
      e.checkVisibility &&
      !e.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      return false;
    const rect = e.getBoundingClientRect();
    if (
      !rect.width ||
      !rect.height ||
      [...document.querySelectorAll("textarea")].filter(visible).length !== 1
    )
      return false;
    if (
      [...document.querySelectorAll('dialog[open],[aria-modal="true"]')].some(
        (d) => visible(d) && !d.contains(e),
      )
    )
      return false;
    const form = e.form;
    if (
      form &&
      [
        ...form.querySelectorAll(
          'input[type="password"],input[autocomplete="one-time-code"],input[autocomplete="username"]',
        ),
      ].some(visible)
    )
      return false;
    const labels = ["placeholder", "data-placeholder", "aria-label"].map((k) =>
      (e.getAttribute(k) || "").trim(),
    );
    const meta = [...labels, e.id, e.name, e.autocomplete].join(" ");
    if (
      /password|passcode|one-time-code|验证码|密码|feedback|反馈|查找|搜索(?:历史|对话|聊天)|search[\s_-]*(?:history|conversations?|chats?)/i.test(
        meta,
      ) ||
      labels.some((s) => /^(?:搜索|search\b)/i.test(s)) ||
      e.getAttribute("role") === "searchbox"
    )
      return false;
    const branded =
      e.id === "chat-input" ||
      labels.some((s) =>
        /(?:给|向)\s*DeepSeek\s*发(?:送)?消息|(?:message|ask)\s+DeepSeek/i.test(
          s,
        ),
      );
    if (branded) return true;
    return (
      (verified.get(e) === true ||
        (confirmFocus && document.visibilityState === "visible")) &&
      !e.closest('[role="search"]') &&
      !/search|搜索/i.test(meta)
    );
  }

  function candidates(saved, root = document, confirmFocus = false) {
    const manual = saved?.startsWith("@tab:");
    const elements = manual
      ? [refs.get(saved)?.deref()].filter((e) => e?.isConnected)
      : [...root.querySelectorAll(saved || selector)];
    return elements.filter(
      (e) =>
        (!verified.has(e) && !exclusion(e, saved)) ||
        recoverable(e, confirmFocus),
    );
  }
  function keyFor(el, confirmFocus = false) {
    if ((exclusion(el) || verified.has(el)) && recoverable(el, confirmFocus)) {
      verified.set(el, verified.get(el) === true || confirmFocus);
      return pin(el);
    }
    if (el.getRootNode() !== document) return pin(el);
    for (const attr of [
      "id",
      "data-testid",
      "aria-label",
      "name",
      "placeholder",
      "contenteditable",
    ]) {
      if (!el.hasAttribute(attr)) continue;
      const v = CSS.escape(el.getAttribute(attr));
      const sel =
        attr === "id" && v ? "#" + v : `${el.localName}[${attr}="${v}"]`;
      if (
        document.querySelectorAll(sel).length === 1 &&
        document.querySelector(sel) === el
      )
        return sel;
    }
    if (document.querySelectorAll(el.localName).length === 1)
      return el.localName;
    return pin(el);
  }
  function pin(el) {
    if (!keys.has(el)) {
      for (const [k, v] of refs) if (!v.deref()?.isConnected) refs.delete(k);
      const id = "@tab:" + crypto.getRandomValues(new Uint32Array(3)).join("-");
      keys.set(el, id);
      refs.set(id, new WeakRef(el));
    }
    return keys.get(el);
  }
  function list() {
    // Enumerate open components only on explicit user request, never on each poll.
    const roots = [document],
      found = [];
    for (const root of roots) {
      found.push(...candidates(null, root));
      for (const el of root.querySelectorAll("*"))
        if (el.shadowRoot) roots.push(el.shadowRoot);
    }
    const options = found
      .filter(
        (el) =>
          !el.disabled &&
          !el.readOnly &&
          !el.closest('[aria-disabled="true"],[aria-readonly="true"]'),
      )
      .map((el, i) => {
        const hint =
          el.getAttribute("placeholder") ||
          el.getAttribute("aria-label") ||
          el.getAttribute("data-placeholder");
        const y = el.getBoundingClientRect().top;
        const position =
          y < 0
            ? "视口上方"
            : y > innerHeight
              ? "视口下方"
              : y > innerHeight / 2
                ? "页面下半部"
                : "页面上半部";
        return {
          key: pin(el),
          label:
            `输入框 ${i + 1} · ${position}` +
            (hint ? " · " + hint.slice(0, 64) : ""),
        };
      });
    return {
      options,
      error: options.length
        ? null
        : (scan().error || "当前页面没有可用的聊天输入框。").replace(
            "若已能打字，请点击“选择聊天输入框”。",
            "若已能打字但列表仍为空，此页面的输入控件未受支持。",
          ),
    };
  }
  function scan(saved, confirmFocus = false) {
    const here = location.host;
    const site = globalThis.__relaySite;
    if (
      site?.id === "deepseek" &&
      /^\/(?:sign_in|sign_up)(?:\/|$)/.test(location.pathname)
    )
      return {
        login: true,
        error: "当前是 DeepSeek 登录页。请先在原标签页登录，进入对话后再连接。",
      };
    const editors = candidates(saved, document, confirmFocus);
    if (!saved && site?.id === "deepseek") {
      const focused = focusNode()?.closest(selector);
      // Prefer the real focused chat editor, including one inside an open component.
      if (
        focused &&
        (focused.id === "chat-input" ||
          ["placeholder", "aria-label", "data-placeholder"].some((k) =>
            /DeepSeek|发送消息/i.test(focused.getAttribute(k) || ""),
          )) &&
        (focused.getRootNode() === document
          ? editors
          : candidates(null, focused.getRootNode())
        ).includes(focused) &&
        !focused.disabled &&
        !focused.readOnly &&
        !focused.closest('[aria-disabled="true"],[aria-readonly="true"]')
      )
        return { box: focused };
    }
    const named = editors.filter(
      (e) =>
        e.matches("#chat-input,#prompt-textarea") ||
        ["placeholder", "data-placeholder", "aria-label"].some((k) =>
          chatHint.test(e.getAttribute(k) || ""),
        ),
    );
    let pool = named.length ? named : editors;
    if (site && !saved) {
      for (const selector of site.editors) {
        const matches = editors.filter((el) => el.matches(selector));
        if (matches.length) {
          pool = matches;
          break;
        }
      }
    }
    if (pool.length > 1)
      return {
        error: `${here}：找到多个可能的聊天输入框。请点击“选择聊天输入框”指定一个。`,
      };
    if (!pool.length) {
      let hint;
      if (saved)
        hint = "已保存的输入框定位不再匹配。请点击“选择聊天输入框”重新指定。";
      else if (["deepseek.com", "www.deepseek.com"].includes(location.hostname))
        hint =
          "这是 DeepSeek 官网。请进入 chat.deepseek.com 的对话页，再选择那个标签页。";
      else if (
        [...document.querySelectorAll('input[type="password"]')].some(visible)
      )
        hint = "当前有登录表单。请完成登录并进入对话页，再重新选择。";
      else if ([...document.querySelectorAll("iframe")].some(visible))
        hint =
          "当前顶层页面没有可用输入框，且含有内嵌页面。若聊天位于内嵌页面，请在独立标签页打开聊天。";
      else
        hint =
          "请打开能直接打字的聊天对话页。若已能打字，请点击“选择聊天输入框”。";
      return { error: `${here}：未识别到聊天输入框。${hint}` };
    }
    const box = pool[0];
    if (
      box.disabled ||
      box.readOnly ||
      box.closest('[aria-disabled="true"],[aria-readonly="true"]')
    )
      return { error: `${here}：聊天输入框暂不可编辑，请等待网页就绪。` };
    return { box };
  }
  async function wait(saved, cancelled = () => false) {
    let result = scan(saved);
    const attempts = globalThis.__relaySite ? 36 : 16;
    for (
      let i = 0;
      !result.box && !result.login && i < attempts && !cancelled();
      i++
    ) {
      await new Promise((r) => setTimeout(r, 300));
      result = scan(saved);
    }
    return result;
  }
  globalThis.__relayComposer = {
    revision: 2,
    selector,
    candidates,
    scan,
    wait,
    diagnostics,
    keyFor,
    list,
  };
})();
