import { describe, it, expect, vi, afterEach } from 'vitest'
import { csvFileName, saveUrlAsFile } from '@/lib/download-file'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function captureClicks() {
  const clicks: { href: string; download: string }[] = []
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicks.push({ href: this.href, download: this.download })
  })
  return clicks
}

describe('saveUrlAsFile', () => {
  it('fetches the bytes and saves them through a blob link under our name', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('a,b\n1,2\n', { status: 200 })),
    )
    URL.createObjectURL = vi.fn(() => 'blob:http://localhost/x')
    URL.revokeObjectURL = vi.fn()
    const clicks = captureClicks()

    await saveUrlAsFile('https://store.example/export.csv?sig=x', 'Feed.csv')

    expect(clicks).toEqual([
      { href: 'blob:http://localhost/x', download: 'Feed.csv' },
    ])
    expect(document.querySelectorAll('a')).toHaveLength(0)
  })

  it('falls back to a plain link when the storage refuses the fetch (CORS)', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed')))
    const clicks = captureClicks()

    await saveUrlAsFile('https://store.example/export.csv?sig=x', 'Feed.csv')

    expect(clicks).toEqual([
      { href: 'https://store.example/export.csv?sig=x', download: '' },
    ])
  })

  it('reports an expired or missing object instead of saving an error page', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('denied', { status: 403 })),
    )
    const clicks = captureClicks()

    await expect(
      saveUrlAsFile('https://store.example/export.csv', 'Feed.csv'),
    ).rejects.toThrow('Download failed (403).')
    expect(clicks).toEqual([])
  })
})

describe('csvFileName', () => {
  it('names the file after the dataset, stripping characters a disk refuses', () => {
    expect(csvFileName('Reactor feed (v2)')).toBe('Reactor feed (v2).csv')
    expect(csvFileName('a/b:c')).toBe('a_b_c.csv')
    expect(csvFileName('  ')).toBe('dataset.csv')
    expect(csvFileName(undefined)).toBe('dataset.csv')
  })
})
