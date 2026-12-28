/** Asks a question with a button for each answer, and focuses the first. Null on Escape. */
export function ask<Answer extends string>(question: string, answers: Record<Answer, string>): Promise<Answer | null> {
  const dialog = document.createElement("dialog");
  const text = document.createElement("p");
  text.id = "question";
  text.textContent = question;
  dialog.setAttribute("aria-labelledby", text.id);

  const buttons = document.createElement("div");
  buttons.className = "buttons";
  for (const [answer, label] of Object.entries<string>(answers)) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", () => dialog.close(answer));
    buttons.append(button);
  }

  dialog.append(text, buttons);
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve((dialog.returnValue || null) as Answer | null);
    });
  });
}
