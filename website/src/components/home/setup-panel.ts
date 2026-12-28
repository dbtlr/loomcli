const COPIED_MS = 2800;

function find<Type extends Element>(root: ParentNode, selector: string, type: new () => Type) {
  const element = root.querySelector(selector);
  if (!(element instanceof type)) {
    throw new TypeError(`The setup panel has no ${selector}.`);
  }
  return element;
}

/** Copies the text, and leaves it selected when the browser refuses every way to copy. */
async function writeClipboard(element: HTMLElement) {
  try {
    await navigator.clipboard.writeText(element.textContent);
    return true;
  } catch {
    const selection = getSelection();
    selection?.selectAllChildren(element);
    // Some embedded browsers offer only this older command.
    const isCopied = document.execCommand('copy');
    if (isCopied) {
      selection?.removeAllRanges();
    }
    return isCopied;
  }
}

export function startSetupPanel() {
  const panel = find(document, '#setup', HTMLElement);
  const button = find(panel, '[data-copy]', HTMLButtonElement);
  const label = find(button, '[data-label]', HTMLElement);
  const status = find(panel, '[role=status]', HTMLElement);
  const idleLabel = label.textContent;
  let resetTimer: ReturnType<typeof setTimeout> | undefined;

  function reset() {
    clearTimeout(resetTimer);
    label.textContent = idleLabel;
    status.textContent = '';
    delete button.dataset['copied'];
  }

  function report(message: string) {
    reset();
    label.textContent = message;
    status.textContent = message;
    resetTimer = setTimeout(reset, COPIED_MS);
  }

  async function copy() {
    const language = find(panel, '[name=language]:checked', HTMLInputElement);
    const request = find(panel, `[data-language=${language.value}] [data-request]`, HTMLElement);
    const isCopied = await writeClipboard(request);
    // The visitor switched language while the browser asked for permission.
    if (!language.checked) {
      return;
    }
    if (isCopied) {
      report('Copied');
      button.dataset['copied'] = '';
    } else {
      report('Text selected. Use Copy.');
    }
  }

  button.addEventListener('click', () => void copy());
  panel.addEventListener('change', reset);
}
