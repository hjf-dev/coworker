export function renderEditorOptions(
  container,
  { options, documentId, error },
  select,
) {
  container.replaceChildren();
  if (!options.length) {
    container.textContent = error || "没有检测到可选的聊天输入框。";
    return;
  }
  for (const { label, key } of options) {
    const item = document.createElement("label"),
      radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "editor";
    const choose = () => select({ key, documentId }, label);
    radio.onchange = choose;
    item.append(radio, document.createTextNode(label));
    container.append(item);
    if (options.length === 1) {
      radio.checked = true;
      choose();
    }
  }
}
