import {
  languageIds,
  preferredLanguage,
  rememberLanguage,
  type Language,
} from '../../project-language.ts';
import { find, writeClipboard } from '../clipboard.ts';

const COPIED_MS = 2800;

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
  const next = find(panel, '[data-setup-link]', HTMLAnchorElement);
  function select(id: Language) {
    find(panel, `[name=language][value=${id}]`, HTMLInputElement).checked = true;
    next.href = `/${id}/getting-started/`;
    reset();
  }

  function restore() {
    select(preferredLanguage());
  }
  restore();
  // Back can restore a stale radio after load, even without the back-forward cache.
  window.addEventListener('pageshow', restore);

  panel.addEventListener('change', () => {
    const radio = find(panel, '[name=language]:checked', HTMLInputElement);
    const id = languageIds.find((value) => value === radio.value);
    if (id) {
      select(id);
      rememberLanguage(id);
    }
  });
}
