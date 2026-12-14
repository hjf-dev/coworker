(() =>
  new Promise((resolve) => {
    globalThis.__relayCancelPicker?.();
    const steps = [
      ["editor", "聊天输入框"],
      ["send", "发送按钮"],
      ["user", "一条你发出的消息正文"],
      ["answer", "一条 AI 回复的正文"],
      ["done", "该回复完成后出现的复制或完成按钮"],
    ];
    const profile = {};
    const composer = globalThis.__relayComposer;
    const editorSelector = composer.selector;
    if (globalThis.__relayEditorOnly) steps.splice(1);
    let index = 0,
      picked,
      exampleUser;
    const host = document.createElement("div");
    host.style.cssText =
      "all:initial!important;position:fixed!important;z-index:2147483647!important;top:8px!important;right:8px!important;";
    const root = host.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>:host{color-scheme:light}section{background:#fff;border:2px solid #385b38;border-radius:6px;padding:12px;color:#172821;font:14px/1.6 system-ui;max-width:min(360px,90vw);box-shadow:0 2px 12px #0003}p{margin:4px 0;overflow-wrap:anywhere}button{margin:3px;padding:5px}i{position:fixed;border:2px solid #41975d;pointer-events:none;box-sizing:border-box}</style><section><b>Relay · 标定网页</b><p id="step"></p><p id="desc">请在已有一问一答的聊天中选择，标定不会发送消息。</p><button id="up" disabled>选择父元素</button><button id="yes" disabled>使用此控件</button><button id="cancel">取消</button></section><i hidden></i>`;
    document.documentElement.append(host);
    const $ = (s) => root.querySelector(s);
    const list = document.createElement("div");
    list.setAttribute("role", "group");
    list.setAttribute("aria-label", "可选聊天输入框");
    list.style.cssText = "max-height:28vh;overflow:auto";
    $("#desc").after(list);
    const refresh = document.createElement("button");
    refresh.textContent = "刷新输入框列表";
    refresh.onclick = () => showEditors();
    list.after(refresh);
    if (steps.length === 1)
      $("#desc").textContent =
        "点击列表中的输入框，或点网页上打字的位置。核对绿色边框后确认。";
    const timer = setTimeout(() => finish(null), 240000);
    function finish(value) {
      clearTimeout(timer);
      for (const ev of events) window.removeEventListener(ev, capture, true);
      host.remove();
      delete globalThis.__relayCancelPicker;
      resolve(value);
    }
    globalThis.__relayCancelPicker = () => finish(null);
    const events = [
      "pointerdown",
      "pointerup",
      "mousedown",
      "mouseup",
      "click",
    ];
    function identity(e) {
      for (const key of [
        "data-message-author-role",
        "data-testid",
        "data-role",
        "data-role-type",
        "aria-label",
      ]) {
        const v = e.getAttribute(key);
        if (v && v.length < 90 && !/\d{5,}/.test(v))
          return `[${key}="${CSS.escape(v)}"]`;
      }
      const cls = [...e.classList]
        .filter((c) => /^[\w-]{1,65}$/.test(c))
        .slice(0, 2);
      return cls.length
        ? e.localName + cls.map((c) => "." + CSS.escape(c)).join("")
        : null;
    }
    function selector(e) {
      const kind = steps[index][0];
      if (kind === "editor") {
        if (!e.matches(editorSelector) || e.getRootNode() !== document)
          return "";
        return composer.keyFor(e);
      }
      if (kind === "send" && e.id) return "#" + CSS.escape(e.id);
      let parts = [];
      for (
        let n = e;
        n &&
        !["html", "body", "main"].includes(n.localName) &&
        parts.length < 5;
        n = n.parentElement
      ) {
        const id = identity(n);
        parts.unshift(id || n.localName);
        if (id || (n === e && kind === "editor" && n.matches("textarea")))
          return parts.join(" > ");
      }
      return "";
    }
    function showEditors() {
      list.replaceChildren();
      const isEditor = steps[index][0] === "editor";
      list.hidden = refresh.hidden = !isEditor;
      if (!isEditor) return;
      const editors = composer
        .candidates()
        .filter((e) => !e.disabled && !e.readOnly);
      if (!editors.length) {
        list.textContent =
          composer.scan().error ||
          "没有可选择的输入框。请打开可打字的聊天页后刷新列表。";
        return;
      }
      for (const [i, el] of editors.entries()) {
        const btn = document.createElement("button");
        const label =
          el.getAttribute("aria-label") ||
          el.getAttribute("placeholder") ||
          el.getAttribute("data-placeholder");
        btn.textContent =
          `输入框 ${i + 1}` + (label ? " · " + label.slice(0, 60) : "");
        btn.onclick = () => {
          if (!el.isConnected) {
            showEditors();
            return;
          }
          el.scrollIntoView({ block: "nearest" });
          show(el);
        };
        list.append(btn);
      }
    }
    function show(e) {
      picked = e;
      const r = e.getBoundingClientRect(),
        ring = $("i");
      ring.hidden = false;
      Object.assign(ring.style, {
        top: r.top + "px",
        left: r.left + "px",
        width: r.width + "px",
        height: r.height + "px",
      });
      const kind = steps[index][0],
        sel = selector(e);
      const edit = e.matches(editorSelector);
      const valid =
        sel &&
        (kind !== "editor" || (edit && composer.scan(sel).box === e)) &&
        (kind !== "answer" ||
          (!exampleUser.matches(sel) && !e.matches(profile.user))) &&
        (kind !== "send" ||
          [...document.querySelectorAll(sel)].filter(
            (n) => n.getClientRects().length,
          ).length === 1);
      $("#desc").textContent = valid
        ? kind === "editor"
          ? "已选中绿色边框内的输入框。"
          : "已选择：" + sel
        : "无法可靠定位。请重选控件，或选择父元素。";
      $("#yes").disabled = !valid;
      $("#up").disabled =
        !e.parentElement ||
        ["body", "html", "main"].includes(e.parentElement.localName);
    }
    function capture(e) {
      if (e.composedPath().includes(host)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (
        e.type !== "pointerdown" ||
        e.button !== 0 ||
        !e.isTrusted ||
        !(e.target instanceof Element)
      )
        return;
      const kind = steps[index][0];
      let n = e.target;
      if (kind === "editor") {
        let box = n.closest(editorSelector);
        if (!box) {
          const editors = composer.candidates();
          for (
            let parent = n;
            parent && !parent.matches("body,html,main");
            parent = parent.parentElement
          ) {
            const inside = editors.filter((el) => parent.contains(el));
            if (inside.length) {
              if (inside.length === 1) box = inside[0];
              break;
            }
          }
        }
        if (box) n = box;
      }
      if (kind === "send" || kind === "done")
        n = n.closest('button,[role="button"]') || n;
      show(n);
    }
    function step() {
      picked = null;
      $("i").hidden = true;
      $("#yes").disabled = $("#up").disabled = true;
      $("#step").textContent =
        `${index + 1} / ${steps.length}：请选择${steps[index][1]}`;
      showEditors();
    }
    $("#cancel").onclick = () => finish(null);
    $("#up").onclick = () => show(picked.parentElement);
    $("#yes").onclick = () => {
      if (!picked || $("#yes").disabled) return;
      if (!picked.isConnected) {
        step();
        $("#desc").textContent = "网页已更新，请重新选择输入框或控件。";
        return;
      }
      profile[steps[index][0]] = selector(picked);
      if (steps[index][0] === "user") exampleUser = picked;
      if (++index === steps.length) finish(profile);
      else step();
    };
    for (const ev of events) window.addEventListener(ev, capture, true);
    step();
  }))();
