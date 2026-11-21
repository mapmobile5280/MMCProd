import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/** Cookie-scoped Supabase client for server components and layouts. */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(items) {
          try {
            items.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Rendering a server component: middleware refreshes the cookies.
          }
        },
      },
    }
  );
}

/** The signed-in user for this request, or null when the caller is anonymous. */
export async function getServerUser() {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (error) return null;
    return data.user ?? null;
  } catch {
    return null;
  }
}
