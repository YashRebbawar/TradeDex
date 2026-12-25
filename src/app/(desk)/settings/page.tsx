import type { Metadata } from "next";
import { ownerOnly } from "@/lib/access";
import { Suspense } from "react";
import { connection } from "next/server";
import { getDesk, isDemo } from "@/lib/data";
import { liveGate } from "@/lib/weekly";
import { broker, liveKeysSet } from "@/lib/broker";
import { LoadingBlock, PageHeader, Panel } from "@/components/ui";
import { SettingsForm } from "@/components/settings-form";
import { ConnectionTest, LiveSwitch } from "@/components/live-switch";
import { TwoStepSignIn } from "@/components/two-step";
import { twoStepStatus } from "@/lib/data/desk";
import { deskHealth } from "@/lib/data/health";
import { UsersPanel } from "@/components/users-panel";
import { listMembers, readSignups } from "@/lib/data/members";
import { HealthPanel } from "@/components/health-panel";
import { LiveRefresh } from "@/components/live-refresh";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <>
      <PageHeader title="Settings" />
      <Suspense fallback={<LoadingBlock />}>
        <SettingsContent />
      </Suspense>
    </>
  );
}

async function SettingsContent() {
  await connection();
  await ownerOnly();
  const now = new Date();
  const desk = await getDesk(now);
  const gate = liveGate(desk.trades, now);
  const demo = isDemo();
  const keys = { paper: broker("paper") !== null, live: liveKeysSet() };
  const [twoStep, health, members, signups] = await Promise.all([twoStepStatus(), deskHealth(), listMembers().catch(() => null), readSignups().catch(() => null)]);

  return (
    <div className="grid gap-4">
      <Panel>
        <SettingsForm settings={desk.settings} />
      </Panel>

      <Panel title="Users">
        {members && signups ? <UsersPanel members={members} signups={signups} /> : <p role="alert" className="text-sm text-loss">The list of users could not be loaded.</p>}
      </Panel>

      <Panel title="Broker connection">
        <ul className="grid gap-2 text-sm">
          {(["paper", "live"] as const).map((a) => (
            <li key={a} className="flex flex-wrap items-center gap-2">
              <span>Alpaca {a} ·</span>
              {demo && a === "paper" ? (
                <span className="text-muted">simulated in demo mode</span>
              ) : keys[a] ? (
                <span className="text-gain">keys set on the server</span>
              ) : (
                <span className={a === "paper" ? "text-warn" : "text-muted"}>no keys set</span>
              )}
              {keys[a] && <ConnectionTest account={a} />}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted">
          Keys live only in server environment variables and the worker&apos;s secrets, never in the browser or the database. Paper and
          live keys are separate variables. Add live keys only after the paper review.
        </p>
      </Panel>

      <div id="health" className="scroll-mt-4">
        <Panel title="Health">
          <div className="-mt-1 mb-2 flex justify-end">
            <LiveRefresh />
          </div>
          <HealthPanel health={health} now={now} />
        </Panel>
      </div>

      <Panel title="Two-step sign-in">
        <TwoStepSignIn status={twoStep} />
      </Panel>

      <Panel title="Paper or live">
        <LiveSwitch paper={desk.settings.paper} gate={gate} liveKeys={keys.live} demo={demo} />
      </Panel>
    </div>
  );
}
