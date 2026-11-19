import type { SearchParams } from '@/lib/summary-period'
import { WorkspaceAlertsContent } from './components/workspace-alerts-content'

export const dynamic = 'force-dynamic'

export default async function WorkspaceAlertsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<SearchParams>
}) {
  const { id } = await params
  const query = await searchParams
  const tab = Array.isArray(query.tab) ? query.tab[0] : query.tab
  return <WorkspaceAlertsContent workspaceId={id} tab={tab} params={query} />
}
