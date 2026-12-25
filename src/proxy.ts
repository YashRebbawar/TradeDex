import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { MEMBER_HOME, memberMayOpen, roleOf } from "@/lib/access-rules";

// Refreshes the Supabase session and sends signed-out visitors to /login.
// In demo mode (no Supabase settings) every page is open.
export async function proxy(request: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return NextResponse.next();

  let response = NextResponse.next({ request });
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });

  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims);
  const path = request.nextUrl.pathname;
  const isLogin = path === "/login" || path === "/join" || path.startsWith("/auth/");

  if (!signedIn && !isLogin) {
    const to = request.nextUrl.clone();
    to.pathname = "/login";
    to.search = "";
    return NextResponse.redirect(to);
  }

  // A second factor is required once one is enrolled: aal2 or back to /login.
  if (signedIn && !isLogin) {
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2") {
      const to = request.nextUrl.clone();
      to.pathname = "/login";
      to.search = "?step=mfa";
      return NextResponse.redirect(to);
    }
    // Members have the gold and Bitcoin pages only; a login the owner has not added (or has removed) has none.
    const role = await roleOf(supabase, data?.claims);
    if (role !== "owner" && !(role === "member" && memberMayOpen(path))) {
      const to = request.nextUrl.clone();
      to.pathname = role ? MEMBER_HOME : "/login";
      to.search = "";
      return NextResponse.redirect(to);
    }
  }
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|manifest.webmanifest|icon.svg|sw.js).*)"],
};
