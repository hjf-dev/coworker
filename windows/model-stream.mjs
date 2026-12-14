// The live snapshot is local and ephemeral; only a completed answer is handed off.
export function liveTurn(key) {
  const start = Date.now();
  let phase = "waiting",
    updated = start,
    text = "";
  return {
    update(next, delta = "") {
      phase = next;
      updated = Date.now();
      text += delta;
      if (text.length > 120000) throw Error("模型回复超过长度限制。");
    },
    snapshot() {
      let preview = text;
      if (key) {
        // A key can straddle two deltas. Withhold an incomplete match as well.
        for (let n = Math.min(key.length - 1, preview.length); n > 0; --n) {
          if (preview.endsWith(key.slice(0, n))) {
            preview = preview.slice(0, -n);
            break;
          }
        }
        preview = preview.replaceAll(key, "[密钥已隐藏]");
      }
      return {
        start,
        updated,
        phase,
        preview: preview.slice(-4000),
        clipped: preview.length > 4000,
      };
    },
  };
}

async function* events(body) {
  let buffer = "",
    lines = [],
    size = 0;
  for await (const chunk of body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    let i;
    while ((i = buffer.indexOf("\n")) !== -1) {
      const line = buffer.slice(0, i).replace(/\r$/, "");
      buffer = buffer.slice(i + 1);
      if (!line) {
        if (lines.length) yield lines.join("\n");
        lines = [];
        size = 0;
      } else if (line.startsWith("data:")) {
        lines.push(line.slice(5).replace(/^ /, ""));
        size += line.length;
      }
      if (size > 1024 * 1024) throw Error("模型流式事件过大。");
    }
    if (buffer.length > 1024 * 1024) throw Error("模型流式事件过大。");
  }
}

export async function readModelStream(body, native, live) {
  let text = "",
    finished = false;
  live.update("connected");
  for await (const event of events(body)) {
    if (!native && event === "[DONE]") {
      finished = true;
      break;
    }
    let msg;
    try {
      msg = JSON.parse(event);
    } catch {
      throw Error("模型返回了无效的流式事件。");
    }
    if (!msg || msg.error || msg.type === "error")
      throw Error("模型服务报告流式请求失败。");
    if (native && msg.type === "message_stop") {
      finished = true;
      break;
    }
    const choice = native
      ? null
      : msg.choices?.find((c) => (c.index ?? 0) === 0);
    const stop = native ? msg.delta?.stop_reason : choice?.finish_reason;
    if (["length", "max_tokens", "content_filter", "refusal"].includes(stop))
      throw Error("模型回复被截断或拦截，未向下一位交接。");
    if (!native && stop) finished = true;
    const delta = native ? msg.delta : choice?.delta;
    const chunk = native
      ? msg.type === "content_block_start" && msg.content_block?.type === "text"
        ? msg.content_block.text
        : delta?.type === "text_delta"
          ? delta.text
          : null
      : delta?.content;
    if (typeof chunk === "string" && chunk) {
      text += chunk;
      live.update("writing", chunk);
    } else if (
      !text &&
      (delta?.reasoning_content ||
        delta?.reasoning ||
        delta?.type === "thinking_delta" ||
        msg.content_block?.type === "thinking")
    ) {
      live.update("reasoning");
    }
  }
  if (!finished) throw Error("模型连接在回复完成前中断，未提交部分回复。");
  return text;
}
