import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { connection } from "next/server";
import { PushToggle } from "@/components/alerts-ui";
import { LiveRefresh } from "@/components/live-refresh";
import { Mt5ConnectForm } from "@/components/mt5-connect";
import { LoadingBlock, PageHeader, Panel } from "@/components/ui";
import { isMember } from "@/lib/access";
import { isDemo } from "@/lib/data";
import { myMembership, myTrading, type Member } from "@/lib/data/members";

export const metadata: Metadata = { title: "My MT5" };

export default function ConnectPage() {
  return (
    <>
      <PageHeader title="My MT5" about="Connect your own MT5 demo account. The desk then trades the gold and Bitcoin signals on it by itself.">
        <LiveRefresh tables={["members"]} />
      </PageHeader>
      <Suspense fallback={<LoadingBlock />}>
        <Connect />
      </Suspense>
    </>
  );
}

const STEPS = [
  "Open a free demo account with a broker that offers MT5, such as Exness. Choose MT5, demo and US dollars.",
  "Make a new password just for this account. Do not reuse one from anywhere else.",
  "Copy the account number and server from the broker's app into the form.",
];

async function Connect() {
  await connection();
  if (!(await isMember())) redirect("/settings");
  const [me, trading] = await Promise.all([myMembership(), myTrading()]);
  const first = !me?.mt5SavedAt;
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2 [&>*]:min-w-0">
      <div className="grid gap-4">
        {me?.mt5SavedAt && <State me={me} trading={trading} now={new Date()} />}
        <Panel title={first ? "Connect your demo account to start" : "Change the account"}>
          <Mt5ConnectForm login={me?.mt5Login ?? ""} server={me?.mt5Server ?? ""} first={first} />
          {first && <p className="mt-4 text-sm text-muted">No account yet? <Link href="/gold" className="text-accent underline">Look at the signals first</Link></p>}
        </Panel>
      </div>
      <div className="grid gap-4">
        <Panel title="How to get one">
          <ol className="grid list-decimal gap-2 pl-5 text-sm text-muted">
            {STEPS.map((s) => <li key={s}>{s}</li>)}
          </ol>
        </Panel>
        <Panel title="Phone alerts">
          <PushToggle vapidKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? null} demo={isDemo()} />
        </Panel>
        <Panel title="Good to know">
          <ul className="grid list-disc gap-1.5 pl-5 text-sm text-muted">
            <li>Demo money only. The desk refuses to trade a real account.</li>
            <li>In past tests most timeframes lost money after costs. This is an experiment, not advice to copy with real money.</li>
            <li>Your password is stored encrypted and is never shown again. MT5 runs on the desk owner&apos;s server, so they could technically reach this account.</li>
            <li>Nobody else sees your trades on this site. The owner sees only your email and whether your MT5 is connected.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}

const STALE_MS = 5 * 60_000;

function State({ me, trading, now }: { me: Member; trading: { gold: boolean; btc: boolean }; now: Date }) {
  const stale = me.mt5State === "running" && (!me.mt5CheckedAt || now.getTime() - new Date(me.mt5CheckedAt).getTime() > STALE_MS);
  const look = {
    none: ["Not connected", "text-muted"],
    waiting: ["Waiting to start", "text-warn"],
    starting: ["Starting", "text-warn"],
    running: ["Connected", "text-gain"],
    full: ["Waiting for room", "text-warn"],
    failed: ["Not connected", "text-loss"],
  }[me.mt5State];
  return (
    <Panel title="Your account">
      <p className={`font-display text-2xl font-semibold ${stale ? "text-warn" : look[1]}`}>{stale ? "Not answering" : look[0]}</p>
      <p className="mt-1 text-sm text-muted">Account {me.mt5Login} on {me.mt5Server}</p>
      {me.mt5Note && <p role={me.mt5State === "failed" ? "alert" : "status"} className="mt-3 text-sm">{me.mt5Note}</p>}
      <p className="mt-3 text-sm">
        Automatic trading: <Link href="/gold-account" className="text-accent underline">gold {trading.gold ? "on" : "off"}</Link>,{" "}
        <Link href="/btc-account" className="text-accent underline">Bitcoin {trading.btc ? "on" : "off"}</Link>
        {me.mt5State !== "running" && (trading.gold || trading.btc) && ". It starts when MT5 is connected"}.
      </p>
    </Panel>
  );
}
