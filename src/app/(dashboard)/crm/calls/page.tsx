import { getCallLogs, getCallAnalytics } from "@/actions/call.actions";
import { CallsTable } from "./_components/calls-table";
import { CallStatsCards } from "./_components/call-stats-cards";
import { CallAnalyticsCharts } from "./_components/call-analytics-charts-lazy";
import { CallDispositionDialog } from "./_components/call-disposition-dialog";
import { PageHeader } from "@/components/layout/page-header";
import { PageHelp } from "@/lib/page-help";
import { auth } from "@/../auth";
import { hasPermission } from "@/lib/permissions";
import { BUTTONS_IN_LOOK, CARDS_IN_LOOK } from "@/app/(dashboard)/contacts/_components/page-look";

export const metadata = {
  title: "Call Log",
};

export default async function CallsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const page = Number(params.page) || 1;
  const direction = params.direction as string | undefined;
  const disposition = params.disposition as string | undefined;
  const agentId = params.agentId as string | undefined;

  // "Log Call" only for people who may log one (logCall needs communications:create).
  const session = await auth();
  const canLogCall = !!session?.user?.role && hasPermission(session.user.role, "communications:create");

  const [logsResult, analyticsResult] = await Promise.all([
    getCallLogs({
      page,
      limit: 20,
      direction: direction as "INBOUND" | "OUTBOUND" | undefined,
      disposition: disposition as
        | "COMPLETED"
        | "NO_ANSWER"
        | "BUSY"
        | "VOICEMAIL"
        | "WRONG_NUMBER"
        | "CALLBACK_REQUESTED"
        | undefined,
      agentId,
    }),
    getCallAnalytics({}),
  ]);

  const logs = logsResult.success ? logsResult.data.data : [];
  const total = logsResult.success ? logsResult.data.total : 0;
  const analytics = analyticsResult.success ? analyticsResult.data : null;

  return (
    <div className={`space-y-6 ${CARDS_IN_LOOK}`}>
      <PageHeader
        title="Call log"
        help={<PageHelp id="call-log" />}
        description="Record direction, outcome, duration and the next call."
      >
        {canLogCall && (
          <div className={BUTTONS_IN_LOOK}>
            <CallDispositionDialog />
          </div>
        )}
      </PageHeader>

      {analytics && <CallStatsCards analytics={analytics} />}

      <CallsTable
        data={logs}
        total={total}
        page={page}
        limit={20}
        outcomeCounts={analytics?.callsByDisposition}
        allCount={analytics?.totalCalls}
      />

      {/* The two charts sit under the list, and only once there is a call to draw. */}
      {analytics && analytics.totalCalls > 0 && <CallAnalyticsCharts analytics={analytics} />}
    </div>
  );
}
