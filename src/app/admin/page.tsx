import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_SESSION_COOKIE, isAdminSessionActive } from "@/lib/admin";
import { loadAdminStats, loadRecentEvents } from "@/lib/adminStats";
import { EVENT_TYPES } from "@/lib/analytics";
import { adminLogout } from "./login/actions";
import styles from "./admin.module.css";

function formatDuration(ms: number): string {
  return ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`;
}

// Keeps the recent-events table scannable - full objects get unreadable
// fast, and there's nothing sensitive in metadata to worry about truncating
// (see src/lib/analytics.ts: no message text, no source code, ever).
function formatMetadata(metadata: Record<string, unknown>): string {
  const entries = Object.entries(metadata);
  if (entries.length === 0) return "-";
  return entries.map(([key, value]) => `${key}=${value}`).join(" ");
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; room?: string }>;
}) {
  const store = await cookies();
  if (!(await isAdminSessionActive(store.get(ADMIN_SESSION_COOKIE)?.value))) redirect("/admin/login");

  const { type, room } = await searchParams;

  let stats: Awaited<ReturnType<typeof loadAdminStats>> | null = null;
  let recentEvents: Awaited<ReturnType<typeof loadRecentEvents>> = [];
  let unavailable = false;
  try {
    [stats, recentEvents] = await Promise.all([loadAdminStats(), loadRecentEvents({ type, roomId: room })]);
  } catch (err) {
    console.error("Failed to load admin stats:", err);
    unavailable = true;
  }

  return (
    <div className={styles.container}>
      <div className={styles.header}>
        <div className={styles.headerRow}>
          <h1 className={styles.title}>Admin</h1>
          <form action={adminLogout}>
            <button type="submit" className={styles.filterClear}>
              Log out
            </button>
          </form>
        </div>
        <p className={styles.subtitle}>
          Usage activity only - no chat text, no submitted code, no execution output. See
          src/lib/analytics.ts for exactly what each event records.
        </p>
      </div>

      {unavailable || !stats ? (
        <p className={styles.empty}>Stats are temporarily unavailable. Try again in a moment.</p>
      ) : (
        <>
          <div className={styles.cardGrid}>
            <div className={styles.card}>
              <span className={styles.cardValue}>{stats.totalEvents.toLocaleString()}</span>
              <span className={styles.cardLabel}>Events logged</span>
            </div>
            <div className={styles.card}>
              <span className={styles.cardValue}>{stats.distinctRooms.toLocaleString()}</span>
              <span className={styles.cardLabel}>Rooms touched</span>
            </div>
            <div className={styles.card}>
              <span className={styles.cardValue}>{stats.distinctUsers.toLocaleString()}</span>
              <span className={styles.cardLabel}>Signed-in users seen</span>
            </div>
            <div className={styles.card}>
              <span className={styles.cardValue}>{stats.currentProSubscribers.toLocaleString()}</span>
              <span className={styles.cardLabel}>Active Pro subscribers</span>
            </div>
          </div>

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Activity, last 14 days</h2>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Room joins</th>
                  <th>Code runs</th>
                </tr>
              </thead>
              <tbody>
                {stats.dailyActivity.map((day) => (
                  <tr key={day.date}>
                    <td>{day.date}</td>
                    <td>{day.roomJoins}</td>
                    <td>{day.codeRuns}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Runs by language</h2>
            {stats.languageRuns.length === 0 ? (
              <p className={styles.empty}>No code has been run yet.</p>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Language</th>
                    <th>Runs</th>
                    <th>Non-zero exit</th>
                    <th>Timed out</th>
                    <th>Avg duration</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.languageRuns.map((row) => (
                    <tr key={row.language}>
                      <td>{row.language}</td>
                      <td>{row.count}</td>
                      <td>{row.errorCount}</td>
                      <td>{row.timedOutCount}</td>
                      <td>{formatDuration(row.avgDurationMs)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Events, all-time</h2>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Count</th>
                </tr>
              </thead>
              <tbody>
                {stats.eventCounts.map((row) => (
                  <tr key={row.type}>
                    <td>{row.type}</td>
                    <td>{row.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section className={styles.section}>
            <h2 className={styles.sectionTitle}>Recent activity</h2>
            <form className={styles.filterRow} method="get">
              <select name="type" defaultValue={type ?? ""} className={styles.filterSelect}>
                <option value="">All types</option>
                {EVENT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
              <input
                type="text"
                name="room"
                defaultValue={room ?? ""}
                placeholder="Room ID"
                className={styles.filterInput}
              />
              <button type="submit" className={styles.filterButton}>
                Filter
              </button>
              {(type || room) && (
                <a href="/admin" className={styles.filterClear}>
                  Clear
                </a>
              )}
            </form>

            {recentEvents.length === 0 ? (
              <p className={styles.empty}>No matching events.</p>
            ) : (
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>Type</th>
                    <th>Room</th>
                    <th>User</th>
                    <th>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {recentEvents.map((event) => (
                    <tr key={event._id}>
                      <td className={styles.nowrap}>{event.createdAt.toLocaleString()}</td>
                      <td>{event.type}</td>
                      <td>{event.roomId ?? "-"}</td>
                      <td>{event.userName ?? (event.userId ? "signed in" : "anonymous")}</td>
                      <td className={styles.metadata}>{formatMetadata(event.metadata)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
    </div>
  );
}
