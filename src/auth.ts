import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub],
  callbacks: {
    // No database adapter is configured, so sessions are JWT-based and
    // NextAuth doesn't surface a stable id on session.user by default -
    // token.sub (GitHub's account id, set by NextAuth itself on first
    // sign-in) is what "My rooms" history (src/app/rooms/) keys off,
    // since it's guaranteed present regardless of whether the user's email
    // is public.
    session({ session, token }) {
      if (session.user && token.sub) session.user.id = token.sub;
      return session;
    },
  },
});
