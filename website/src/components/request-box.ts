import { find, writeClipboard } from './clipboard.ts';

const COPIED_MS = 2800;

function startRequestBox(box: Element) {
  const button = find(box, 'button', HTMLButtonElement);
  const request = find(box, '[data-request]', HTMLElement);
  const status = find(box, '[role=status]', HTMLElement);
  let resetTimer: ReturnType<typeof setTimeout> | undefined;

  function reset() {
    clearTimeout(resetTimer);
    status.textContent = '';
    status.classList.add('sr-only');
    delete button.dataset['copied'];
  }

  async function copy() {
    const isCopied = await writeClipboard(request);
    reset();
    status.textContent = isCopied ? 'Copied' : 'Text selected. Use Copy.';
    status.classList.toggle('sr-only', isCopied);
    if (isCopied) {
      button.dataset['copied'] = '';
      resetTimer = setTimeout(reset, COPIED_MS);
    }
  }

  button.addEventListener('click', () => void copy());
  button.hidden = false;
}

/** Makes every request box on the page copy its own text. */
export function startRequestBoxes() {
  for (const box of document.querySelectorAll('.request-box')) {
    startRequestBox(box);
  }
}
