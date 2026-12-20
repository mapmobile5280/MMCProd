import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { demoteStaffToCustomer } from '@/lib/staff-policy';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
);

/**
 * Guarantees that a signed-in user (Google/OAuth or email) has a profiles row.
 * Only fills in missing identity fields — it never touches role, status or
 * anything staff-managed.
 */
export async function POST(request: NextRequest) {
  try {
    const header = request.headers.get('authorization') || '';
    if (!header.toLowerCase().startsWith('bearer ')) {
      return NextResponse.json({ error: 'Missing access token' }, { status: 401 });
    }

    const token = header.slice(7).trim();
    const { data, error } = await supabase.auth.getUser(token);
    if (error || !data?.user) {
      return NextResponse.json({ error: 'Invalid session' }, { status: 401 });
    }

    const user = data.user;
    const meta = (user.user_metadata || {}) as Record<string, string | undefined>;

    // The OAuth callback sends this marker. Google sign-in is always a customer
    // session, even when the email belongs to an existing staff profile.
    let requestedProvider = '';
    try {
      const body = await request.json();
      requestedProvider = String(body?.provider || '').toLowerCase();
    } catch {
      // Password sign-in calls this route with no body.
    }
    const authProvider = String((user.app_metadata as Record<string, unknown> | undefined)?.provider || '').toLowerCase();
    const googleSignIn = requestedProvider === 'google' || authProvider === 'google';

    const fullName = String(
      meta.full_name ||
        meta.name ||
        [meta.given_name, meta.family_name].filter(Boolean).join(' ') ||
        (user.email ? user.email.split('@')[0] : 'Customer')
    ).trim();
    const firstName = meta.given_name || fullName.split(' ')[0] || null;
    const lastName = meta.family_name || fullName.split(' ').slice(1).join(' ') || null;
    const avatarUrl = meta.avatar_url || meta.picture || null;

    const { data: existing } = await supabase
      .from('profiles')
      .select('id, email, full_name, first_name, last_name, avatar_url, role, status, phone_number, birthday')
      .eq('id', user.id)
      .maybeSingle();

    if (existing) {
      let role = existing.role;
      if (googleSignIn) {
        try {
          const demoted = await demoteStaffToCustomer(supabase, existing);
          if (demoted) role = 'customer';
        } catch (demotionError) {
          console.error('ensure-profile: could not remove staff role on Google sign-in:', demotionError);
          return NextResponse.json({ error: 'Failed to secure account' }, { status: 500 });
        }
      }

      const updates: Record<string, string | null> = {};
      if (!existing.full_name && fullName) updates.full_name = fullName;
      if (!existing.first_name && firstName) updates.first_name = firstName;
      if (!existing.last_name && lastName) updates.last_name = lastName;
      if (!existing.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
      if (!existing.email && user.email) updates.email = user.email;

      if (Object.keys(updates).length > 0) {
        const { error: updateError } = await supabase
          .from('profiles')
          .update(updates)
          .eq('id', user.id);

        if (updateError) {
          console.error('ensure-profile update failed:', updateError);
        }
      }

      // Customer numbers are minted by the profiles trigger on insert and are
      // never rewritten here — staff rows must not acquire a customer number.
      return NextResponse.json({ profile: { ...existing, role, ...updates } });
    }

    const { data: profile, error: insertError } = await supabase
      .from('profiles')
      .insert({
        id: user.id,
        email: user.email,
        full_name: fullName,
        first_name: firstName,
        last_name: lastName,
        avatar_url: avatarUrl,
        role: 'customer',
        status: 'active',
        preferences: {},
      })
      .select()
      .single();

    if (insertError) {
      console.error('ensure-profile insert failed:', insertError);
      return NextResponse.json({ error: 'Failed to create profile' }, { status: 500 });
    }

    return NextResponse.json({ profile });
  } catch (error) {
    console.error('ensure-profile error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
