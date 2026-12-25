import "server-only";
import { supabaseAdmin } from "../supabase/admin";

const [FIRST_PORT, LAST_PORT] = [18820, 18899];

type NewMember = { user_id: string; email: string; active?: boolean; pending?: boolean; self_joined?: boolean; told_owner?: boolean };

/** Adds a person with the lowest free port for their MT5. Two at once can pick the same one, so it tries again. */
export async function insertMember(row: NewMember): Promise<void> {
  const db = supabaseAdmin();
  for (let tries = 1; ; tries++) {
    const { data, error } = await db.from("members").select("port");
    if (error) throw new Error(error.message);
    const taken = new Set(data.map((m) => m.port));
    let port = FIRST_PORT;
    while (taken.has(port)) port++;
    if (port > LAST_PORT) throw new Error("There is no room for more people.");
    const ins = await db.from("members").insert({ ...row, port });
    if (!ins.error) return;
    if (ins.error.code !== "23505" || tries === 4) throw new Error(ins.error.message);
  }
}
