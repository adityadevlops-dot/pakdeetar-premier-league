import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { normalizeSupabaseKey, normalizeSupabaseUrl } from "@/lib/supabase/url";

/**
 * Guards /admin (except the login page itself, which must never run this
 * code or be redirected to itself). Only a signed-in, non-anonymous user
 * listed in `admins` may pass — everyone else goes to /admin/login.
 * The database RLS policies enforce the same rule; this is just the door.
 *
 * Wrapped so a missing env var or a Supabase hiccup can never 500 the site:
 * on any error we fail closed for /admin and fail open everywhere else.
 */
export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === "/admin/login" || pathname.startsWith("/admin/login/")) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  try {
    const url = normalizeSupabaseUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
    const anonKey = normalizeSupabaseKey(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    const supabase = createServerClient(url, anonKey, {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    });

    const { data } = await supabase.auth.getUser();
    const user = data.user;
    const isAnonymous =
      (user?.app_metadata as { is_anonymous?: boolean } | undefined)
        ?.is_anonymous === true;

    let allowed = false;
    if (user && !isAnonymous) {
      const { data: adminRow } = await supabase
        .from("admins")
        .select("user_id")
        .eq("user_id", user.id)
        .maybeSingle();
      allowed = !!adminRow;
    }

    if (!allowed) {
      const login = request.nextUrl.clone();
      login.pathname = "/admin/login";
      return NextResponse.redirect(login);
    }
  } catch {
    const login = request.nextUrl.clone();
    login.pathname = "/admin/login";
    return NextResponse.redirect(login);
  }

  return response;
}

export const config = {
  matcher: ["/admin/:path*"],
};
