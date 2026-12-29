/** The element a copy control needs, or an error that names what its markup has lost. */
export function find<Type extends Element>(
  root: ParentNode,
  selector: string,
  type: new () => Type,
) {
  const element = root.querySelector(selector);
  if (!(element instanceof type)) {
    throw new TypeError(`The markup has no ${selector}.`);
  }
  return element;
}

/** Copies the text, and leaves it selected when the browser refuses every way to copy. */
export async function writeClipboard(element: HTMLElement) {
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
