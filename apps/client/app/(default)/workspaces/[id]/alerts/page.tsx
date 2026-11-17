import { WorkspaceAlertsContent } from './components/workspace-alerts-content'

export const dynamic = 'force-dynamic'

export default async function WorkspaceAlertsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ tab?: string; date?: string }>
}) {
  const { id } = await params
  const { tab, date } = await searchParams
  return <WorkspaceAlertsContent workspaceId={id} tab={tab} date={date} />
}
