import { adminLogin } from "./actions";
import styles from "../admin.module.css";

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;

  return (
    <div className={styles.loginContainer}>
      <form action={adminLogin} className={styles.loginCard}>
        <h1 className={styles.title}>Admin</h1>
        <input
          type="password"
          name="key"
          placeholder="Admin key"
          required
          autoFocus
          className={styles.filterInput}
        />
        <button type="submit" className={styles.filterButton}>
          Unlock
        </button>
        {/* One generic message either way (wrong key or rate-limited) -
            no need to tell a guesser which countermeasure they hit. */}
        {error && <p className={styles.loginError}>Incorrect key, or too many attempts. Try again shortly.</p>}
      </form>
    </div>
  );
}
