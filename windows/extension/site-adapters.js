// Per-site DOM rules adapted from AI-CrossTalk; see THIRD_PARTY_NOTICES.txt.
const sites = [
  {
    id: "deepseek",
    name: "DeepSeek",
    home: "https://chat.deepseek.com/",
    origins: ["https://chat.deepseek.com"],
    editors: [
      "#chat-input",
      'textarea[placeholder*="DeepSeek" i]',
      'textarea[placeholder*="发送"],textarea[placeholder*="输入"]',
      "textarea",
      "[contenteditable]",
    ],
    answers:
      '.ds-markdown--block,.ds-message .ds-markdown,[class~="ds-markdown"]',
    users: '.ds-message,[data-message-author-role="user"]',
    send: 'button[aria-label="发送"],button[aria-label="Send" i],[role="button"][aria-label="发送"]',
  },
  {
    id: "doubao",
    name: "豆包",
    home: "https://www.doubao.com/chat/",
    origins: [
      "https://www.doubao.com",
      "https://doubao.com",
      "https://chat.doubao.com",
      "https://bot.doubao.com",
    ],
    editors: [
      '[data-testid="chat_input_input"]',
      "textarea.semi-input-textarea",
      'textarea[placeholder*="豆包"],textarea[placeholder*="发消息"]',
      "textarea",
      "[contenteditable]",
    ],
    answers:
      '[class*="message-block-container"] [class*="flow-markdown-body"],[data-testid="receive_message"] .markdown-body,[data-message-author-role="assistant"]',
    users:
      '[data-testid="send_message"],[data-message-author-role="user"],[class*="message-block-container"]',
    send: '[data-testid="chat_input_send_button"],#flow-end-msg-send,button[aria-label="发送"],button[aria-label="Send" i]',
  },
];
export const siteById = (id) => sites.find((s) => s.id === id);
export const siteByName = (name) =>
  sites.find((s) =>
    [s.id, s.name.toLowerCase()].includes(name?.trim().toLowerCase()),
  );
export function siteForUrl(address) {
  try {
    const { origin } = new URL(address);
    return sites.find((s) => s.origins.includes(origin));
  } catch {
    return undefined;
  }
}
