/**
 * Save a file from a URL without leaving the page or opening a tab.
 *
 * `window.open` after an `await` loses the click's user activation, so a
 * popup blocker could swallow the download, and even when it opened it left
 * the user on a new tab. Fetching the bytes and clicking a same-origin
 * `blob:` link saves the file in place, under the name we choose.
 *
 * If the fetch itself is refused (object storage without CORS for this
 * origin), fall back to clicking a plain link to the URL: a CSV response is
 * not rendered by the browser, so it still downloads, just under the
 * server's name.
 */
export async function saveUrlAsFile(
  url: string,
  fileName: string,
): Promise<void> {
  let blob: Blob
  try {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Download failed (${res.status}).`)
    blob = await res.blob()
  } catch (err) {
    if (err instanceof TypeError) {
      clickLink(url)
      return
    }
    throw err
  }
  const objectUrl = URL.createObjectURL(blob)
  try {
    clickLink(objectUrl, fileName)
  } finally {
    // Revoke after the click has been dispatched, not before it is handled.
    setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000)
  }
}

function clickLink(href: string, fileName?: string) {
  const a = document.createElement('a')
  a.href = href
  if (fileName) a.download = fileName
  a.rel = 'noreferrer'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** `Reactor feed (v2)` -> `Reactor feed (v2).csv`, without characters a
 *  file system refuses. */
export function csvFileName(name: string | null | undefined): string {
  const base = (name ?? '').replace(/[\\/:*?"<>|]+/g, '_').trim()
  return `${base || 'dataset'}.csv`
}
