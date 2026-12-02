import type { SearchParams } from '@/lib/summary-period'
import { AlertsPageContent } from './components/alerts-page-content'

export const dynamic = 'force-dynamic'

export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const tab = Array.isArray(params.tab) ? params.tab[0] : params.tab
  return <AlertsPageContent tab={tab} params={params} />
}
