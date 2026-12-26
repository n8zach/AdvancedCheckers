// Queue decisions so simultaneous network prompts cannot overwrite one another.
export function createDialog(dialog) {
  const title = dialog.querySelector('[data-dialog-title]');
  const message = dialog.querySelector('[data-dialog-message]');
  const actions = dialog.querySelector('[data-dialog-actions]');
  let queue = Promise.resolve();

  function confirm({ heading, text, accept, cancel }) {
    const show = () => new Promise(resolve => {
      const previousFocus = document.activeElement;
      title.textContent = heading;
      message.textContent = text;
      actions.replaceChildren();
      const no = document.createElement('button');
      no.type = 'button';
      no.className = 'button subtle';
      no.textContent = cancel;
      const yes = document.createElement('button');
      yes.type = 'button';
      yes.className = 'button';
      yes.textContent = accept;
      actions.append(no, yes);
      let result = false;
      no.addEventListener('click', () => dialog.close());
      yes.addEventListener('click', () => { result = true; dialog.close(); });
      dialog.addEventListener('close', () => {
        previousFocus?.focus();
        resolve(result);
      }, { once: true });
      dialog.showModal();
      no.focus();
    });
    const result = queue.then(show);
    queue = result.then(() => undefined);
    return result;
  }
  return { confirm };
}
