import Link from "next/link";
import {
  ArrowUpRight,
  CheckCircle2,
  CircleSlash,
  GitBranch,
  Globe,
  RefreshCw,
  Server,
} from "lucide-react";

export const dynamic = "force-dynamic";

/**
 * The site's own console page.
 *
 * Deployment moved to Vercel, so this is the one place that answers "what is
 * live right now": which environment the request is running in, the commit it was
 * built from, and — when a read token is configured — the last few deployments
 * with their state. It never prints a secret: the token is only used server-side
 * and the checklist below lists variable *names*.
 */

const DEFAULT_SITE_URL = "https://map-mobile-site-tstsalazar92-5102.vercel.app";

function siteUrl(): string {
  const configured =
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.NEXT_PUBLIC_SITE_URL ||
    "";
  if (!configured) return DEFAULT_SITE_URL;
  return configured.startsWith("http") ? configured : `https://${configured}`;
}

type Deployment = {
  id?: string;
  url?: string;
  state?: string;
  target?: string | null;
  created?: number;
  meta?: { githubCommitMessage?: string; githubCommitRef?: string; githubCommitSha?: string };
};

async function recentDeployments(): Promise<{ deployments: Deployment[]; error: string | null }> {
  const token = process.env.VERCEL_API_TOKEN || "";
  const projectId = process.env.VERCEL_PROJECT_ID || "";
  if (!token || !projectId) return { deployments: [], error: null };

  const teamId = process.env.VERCEL_TEAM_ID || "";
  const query = new URLSearchParams({ projectId, limit: "6" });
  if (teamId) query.set("teamId", teamId);

  try {
    const response = await fetch(`https://api.vercel.com/v6/deployments?${query.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!response.ok) {
      return { deployments: [], error: `Vercel answered ${response.status}` };
    }
    const json = (await response.json()) as { deployments?: Deployment[] };
    return { deployments: json.deployments ?? [], error: null };
  } catch {
    return { deployments: [], error: "Could not reach Vercel" };
  }
}

function stateTone(state: string | undefined): string {
  switch (state) {
    case "READY":
      return "text-emerald-400 border-emerald-500/30 bg-emerald-500/10";
    case "ERROR":
    case "CANCELED":
      return "text-red-400 border-red-500/30 bg-red-500/10";
    case "BUILDING":
    case "INITIALIZING":
    case "QUEUED":
      return "text-amber-400 border-amber-500/30 bg-amber-500/10";
    default:
      return "text-foreground/60 border-white/10 bg-white/5";
  }
}

function when(ms: number | undefined): string {
  if (!ms) return "—";
  return new Date(ms).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

const REQUIRED_ENV = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "STRIPE_SECRET_KEY",
  "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "BETTER_AUTH_SECRET",
  "TECH_SESSION_SECRET",
  "CRON_SECRET",
];

export default async function SiteConsolePage() {
  const { deployments, error } = await recentDeployments();
  const url = siteUrl();
  const env = process.env.VERCEL_ENV || "local";
  const commit = (process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 7);
  const message = process.env.VERCEL_GIT_COMMIT_MESSAGE || "";
  const region = process.env.VERCEL_REGION || "";
  const projectId = process.env.VERCEL_PROJECT_ID || "";
  const dashboard = projectId ? `https://vercel.com/dashboard` : "https://vercel.com/dashboard";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-2xl font-black tracking-tight text-white">Deployed site</h2>
          <p className="mt-1 max-w-2xl text-sm text-foreground/50">
            MAPmobile publishes to Vercel. The Freebuff page is retired: what is on
            Vercel is the site, and the deployment below is what customers are
            actually served.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href={url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-xl border border-primary/30 bg-primary/10 px-4 py-2 text-[10px] font-black uppercase tracking-widest text-primary"
          >
            <Globe className="h-4 w-4" />
            Open site
          </Link>
          <Link
            href={dashboard}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-2 text-[10px] font-black uppercase tracking-widest text-foreground/70"
          >
            <ArrowUpRight className="h-4 w-4" />
            Vercel dashboard
          </Link>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Environment", value: env, icon: Server },
          { label: "Host", value: url.replace(/^https?:\/\//, ""), icon: Globe },
          { label: "Commit", value: commit || "—", icon: GitBranch },
          { label: "Region", value: region || "—", icon: Server },
        ].map((card) => (
          <div key={card.label} className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
            <div className="flex items-center gap-2 text-[9px] font-black uppercase tracking-widest text-foreground/40">
              <card.icon className="h-3.5 w-3.5" />
              {card.label}
            </div>
            <p className="mt-2 truncate text-sm font-bold text-white" title={card.value}>
              {card.value}
            </p>
          </div>
        ))}
      </div>

      {message ? (
        <p className="rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4 text-xs text-foreground/60">
          <span className="font-black uppercase tracking-widest text-[9px] text-foreground/40">
            Running commit
          </span>
          <br />
          {message}
        </p>
      ) : null}

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 className="text-sm font-black uppercase tracking-widest text-white/70">
            Recent deployments
          </h3>
          <RefreshCw className="h-4 w-4 text-foreground/30" />
        </div>

        {!process.env.VERCEL_API_TOKEN || !process.env.VERCEL_PROJECT_ID ? (
          <div className="space-y-2 text-xs text-foreground/50">
            <p className="flex items-center gap-2 font-bold text-amber-400">
              <CircleSlash className="h-4 w-4" />
              Deployment history is not configured
            </p>
            <p>
              Set <code className="text-foreground/70">VERCEL_API_TOKEN</code> and{" "}
              <code className="text-foreground/70">VERCEL_PROJECT_ID</code> in the
              Vercel project environment to list builds here. Until then, the commit
              and environment above still describe exactly what is serving traffic.
            </p>
          </div>
        ) : error ? (
          <p className="text-xs text-red-400">{error}</p>
        ) : deployments.length === 0 ? (
          <p className="text-xs text-foreground/50">No deployments returned.</p>
        ) : (
          <div className="divide-y divide-white/5">
            {deployments.map((deployment) => (
              <div key={deployment.id || deployment.url} className="flex flex-wrap items-center gap-3 py-3">
                <span
                  className={`rounded-lg border px-2 py-1 text-[9px] font-black uppercase tracking-widest ${stateTone(deployment.state)}`}
                >
                  {deployment.state || "unknown"}
                </span>
                <span className="min-w-0 flex-1 truncate text-xs font-bold text-white/70">
                  {deployment.meta?.githubCommitMessage || deployment.url || deployment.id}
                </span>
                <span className="text-[10px] font-black uppercase tracking-widest text-foreground/35">
                  {deployment.target || "preview"}
                </span>
                <span className="text-[10px] text-foreground/40">{when(deployment.created)}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5">
        <h3 className="mb-3 text-sm font-black uppercase tracking-widest text-white/70">
          How a change goes live
        </h3>
        <ol className="space-y-2 text-xs text-foreground/55">
          <li>1. Commit on the app branch, then push to the repository Vercel builds.</li>
          <li>2. Vercel builds production from <code>main</code>; the build log lives in the dashboard.</li>
          <li>3. The deployment replaces the production alias once the build is READY.</li>
        </ol>

        <h3 className="mb-3 mt-6 text-sm font-black uppercase tracking-widest text-white/70">
          Environment variables
        </h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {REQUIRED_ENV.map((name) => {
            const present = Boolean(process.env[name]);
            return (
              <div key={name} className="flex items-center gap-2 text-[11px]">
                {present ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <CircleSlash className="h-3.5 w-3.5 shrink-0 text-red-400" />
                )}
                <code className={present ? "text-foreground/60" : "text-red-400/80"}>{name}</code>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
