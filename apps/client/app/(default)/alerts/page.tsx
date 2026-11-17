import { AlertsPageContent } from './components/alerts-page-content'

export const dynamic = 'force-dynamic'

export default async function AlertsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; date?: string }>
}) {
  const { tab, date } = await searchParams
  return <AlertsPageContent tab={tab} date={date} />
}
