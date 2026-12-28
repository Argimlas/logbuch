import { strings } from "./strings";

export type Answer = "save" | "discard" | "cancel";

const answers: Answer[] = ["save", "discard", "cancel"];

/** Asks what to do with unsaved changes. Escape cancels. */
export function askUnsaved(path: string): Promise<Answer> {
  const dialog = document.createElement("dialog");
  const text = document.createElement("p");
  text.id = "question";
  text.textContent = strings.question.text(path);
  dialog.setAttribute("aria-labelledby", text.id);

  const buttons = document.createElement("div");
  buttons.className = "buttons";
  for (const answer of answers) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = strings.question[answer];
    button.addEventListener("click", () => dialog.close(answer));
    buttons.append(button);
  }

  dialog.append(text, buttons);
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => {
      dialog.remove();
      resolve((dialog.returnValue || "cancel") as Answer);
    });
  });
}
