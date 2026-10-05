import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";
import { getUserPlan } from "@/lib/billing";
import { logEvent } from "@/lib/analytics";

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub],
  callbacks: {
    // JWT sessions don't surface a stable id by default - token.sub is what
    // "My rooms" history and billing both key off. Plan is read fresh from
    // Mongo on every session check (not cached in the JWT) so a
    // webhook-driven upgrade/downgrade takes effect on the next request
    // instead of waiting for the token to refresh.
    async session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
        session.user.plan = await getUserPlan(token.sub);
      }
      return session;
    },
  },
  events: {
    // Fires once per actual sign-in, unlike the session callback above
    // (which runs on every session check) - the right place to count
    // sign-ins without massively over-counting.
    async signIn({ user }) {
      if (user.id) await logEvent("signed_in", { userId: user.id, userName: user.name ?? null });
    },
  },
});
