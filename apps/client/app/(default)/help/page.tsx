import { HelpContent } from './components/help-content'
import { parseHelpSection } from './components/help-nav'

export default async function HelpPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string | string[] }>
}) {
  const { section } = await searchParams
  const initial = parseHelpSection(section)
  // Keyed on the section so a link to another one (the sidebar's "Help &
  // FAQ" while already on Help) remounts instead of keeping the old tab.
  return <HelpContent key={initial} initialSection={initial} />
}
