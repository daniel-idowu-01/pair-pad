import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { getUserPlan } from "@/lib/billing";
import { logEvent } from "@/lib/analytics";
import { emailUserName, normalizeEmail, verifyEmailOtp } from "@/lib/emailOtp";

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt" },
  providers: [
    Credentials({
      id: "email-otp",
      name: "Email code",
      credentials: {
        email: { label: "Email", type: "email" },
        code: { label: "Code", type: "text" },
      },
      async authorize(credentials) {
        const email = typeof credentials?.email === "string" ? normalizeEmail(credentials.email) : null;
        const code = typeof credentials?.code === "string" ? credentials.code.trim() : "";
        if (!email || !(await verifyEmailOtp(email, code))) return null;

        return {
          id: `email:${email}`,
          email,
          name: emailUserName(email),
        };
      },
    }),
  ],
  callbacks: {
    async session({ session, token }) {
      if (session.user && token.sub) {
        session.user.id = token.sub;
        session.user.plan = await getUserPlan(token.sub);
      }
      return session;
    },
  },
  events: {
    async signIn({ user }) {
      if (user.id) await logEvent("signed_in", { userId: user.id, userName: user.name ?? null });
    },
  },
});
