import { getEventsCollection, getUsersCollection, type EventDoc } from "@/lib/mongo";
import { isEventType, type EventType } from "@/lib/analytics";
import { activeProFilter } from "@/lib/billing";

export type EventTypeCount = { type: string; count: number };
export type LanguageRunStats = {
  language: string;
  count: number;
  errorCount: number;
  timedOutCount: number;
  avgDurationMs: number;
};
export type DailyActivity = { date: string; roomJoins: number; codeRuns: number };

export type AdminStats = {
  totalEvents: number;
  distinctRooms: number;
  distinctUsers: number;
  currentProSubscribers: number;
  eventCounts: EventTypeCount[];
  languageRuns: LanguageRunStats[];
  dailyActivity: DailyActivity[];
};

const ACTIVITY_DAYS = 14;

async function countDistinct(field: "roomId" | "userId"): Promise<number> {
  const events = await getEventsCollection();
  const rows = await events
    .aggregate([{ $match: { [field]: { $ne: null } } }, { $group: { _id: `$${field}` } }, { $count: "total" }])
    .toArray();
  return (rows[0]?.total as number) ?? 0;
}

// One UTC day's count for a single event type - called twice (room_joined,
// code_run) and merged by date, rather than one combined $facet pipeline.
// This dataset is small enough that the extra round trip doesn't matter,
// and two simple pipelines are easier to read than one nested one.
async function dailyCounts(type: EventType, since: Date): Promise<Map<string, number>> {
  const events = await getEventsCollection();
  const rows = await events
    .aggregate([
      { $match: { type, createdAt: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } },
          count: { $sum: 1 },
        },
      },
    ])
    .toArray();
  return new Map(rows.map((r) => [r._id as string, r.count as number]));
}

function lastNDates(n: number): string[] {
  const dates: string[] = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - i));
    dates.push(d.toISOString().slice(0, 10));
  }
  return dates;
}

export async function loadAdminStats(): Promise<AdminStats> {
  const events = await getEventsCollection();
  const users = await getUsersCollection();
  const since = new Date(Date.now() - ACTIVITY_DAYS * 24 * 60 * 60 * 1000);

  const [totalEvents, distinctRooms, distinctUsers, currentProSubscribers, eventCountRows, languageRunRows, roomJoinsByDay, codeRunsByDay] =
    await Promise.all([
      events.countDocuments({}),
      countDistinct("roomId"),
      countDistinct("userId"),
      users.countDocuments(activeProFilter()),
      events.aggregate([{ $group: { _id: "$type", count: { $sum: 1 } } }, { $sort: { count: -1 } }]).toArray(),
      events
        .aggregate([
          { $match: { type: "code_run" } },
          {
            $group: {
              _id: "$metadata.language",
              count: { $sum: 1 },
              errorCount: { $sum: { $cond: [{ $ne: ["$metadata.exitCode", 0] }, 1, 0] } },
              timedOutCount: { $sum: { $cond: ["$metadata.timedOut", 1, 0] } },
              avgDurationMs: { $avg: "$metadata.durationMs" },
            },
          },
          { $sort: { count: -1 } },
        ])
        .toArray(),
      dailyCounts("room_joined", since),
      dailyCounts("code_run", since),
    ]);

  const dailyActivity = lastNDates(ACTIVITY_DAYS).map((date) => ({
    date,
    roomJoins: roomJoinsByDay.get(date) ?? 0,
    codeRuns: codeRunsByDay.get(date) ?? 0,
  }));

  return {
    totalEvents,
    distinctRooms,
    distinctUsers,
    currentProSubscribers,
    eventCounts: eventCountRows.map((r) => ({ type: r._id as string, count: r.count as number })),
    languageRuns: languageRunRows.map((r) => ({
      language: (r._id as string) ?? "unknown",
      count: r.count as number,
      errorCount: r.errorCount as number,
      timedOutCount: r.timedOutCount as number,
      avgDurationMs: Math.round((r.avgDurationMs as number) ?? 0),
    })),
    dailyActivity,
  };
}

export async function loadRecentEvents(
  filter: { type?: string; roomId?: string },
  limit = 50
): Promise<EventDoc[]> {
  const events = await getEventsCollection();
  const query: Record<string, unknown> = {};
  if (filter.type && isEventType(filter.type)) query.type = filter.type;
  if (filter.roomId) query.roomId = filter.roomId;
  return events.find(query).sort({ createdAt: -1 }).limit(limit).toArray();
}
