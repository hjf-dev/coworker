// Only the final, verified reply belongs in the persisted run or the next prompt.
const reasons = {
  pickup: "标签页未及时领取任务",
  preparing: "标签页领取任务后未及时申请发送",
  legacy: "已领取发送权，但未收到最终回复",
  echo: "已领取发送权，但未能确认原网页显示了本轮提问",
  answer: "已确认本轮提问，但未识别到对应的新回答",
  streaming: "已检测到新回答，但未能确认回答完成",
};

export function webTurnMonitor(onTimeout, maxMs = 300_000) {
  const turns = new Map();
  function clear(run) {
    clearTimeout(turns.get(run)?.timer);
    turns.delete(run);
  }
  function expire(run, w) {
    if (turns.get(run) !== w) return;
    clear(run);
    onTimeout(
      run,
      w.key,
      `${reasons[w.phase]}，本轮已超时。请核对原聊天，未自动重发。`,
    );
  }
  function schedule(run, w, phase, duration) {
    w.phase = phase;
    w.deadline = Math.min(w.hardEnd, Date.now() + duration);
    clearTimeout(w.timer);
    w.timer = setTimeout(
      () => expire(run, w),
      Math.max(0, w.deadline - Date.now()),
    );
    w.timer.unref?.();
  }
  function current(run) {
    const w = turns.get(run);
    if (w && Date.now() >= w.deadline) {
      expire(run, w);
      return;
    }
    return w;
  }
  return {
    clear,
    begin(run, key) {
      clear(run);
      const w = { key, hardEnd: Date.now() + maxMs, preview: "", chars: 0 };
      turns.set(run, w);
      schedule(run, w, "pickup", 60_000);
    },
    pickup(run) {
      const w = current(run);
      if (w?.phase === "pickup") w.phase = "preparing";
    },
    claim(run, reports) {
      const w = current(run);
      if (!w) return false;
      schedule(run, w, reports ? "echo" : "legacy", reports ? 45_000 : maxMs);
      return true;
    },
    progress(run, msg) {
      const w = current(run);
      if (
        !w ||
        w.key !== msg.turn ||
        !["echo", "answer", "streaming"].includes(w.phase)
      )
        return false;
      if (msg.phase === "posted") {
        if (w.phase === "echo") schedule(run, w, "answer", 90_000);
      } else if (
        msg.phase === "streaming" &&
        typeof msg.preview === "string" &&
        msg.preview.length > 0 &&
        msg.preview.length <= 2000 &&
        Number.isSafeInteger(msg.chars) &&
        msg.chars >= msg.preview.length
      ) {
        if (w.phase !== "streaming") schedule(run, w, "streaming", maxMs);
        w.preview = msg.preview;
        w.chars = msg.chars;
      } else return false;
      return true;
    },
    snapshot(run) {
      const w = current(run);
      if (w)
        return {
          phase: w.phase,
          deadline: w.deadline,
          preview: w.preview,
          chars: w.chars,
        };
    },
  };
}
