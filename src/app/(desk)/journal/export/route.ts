import { getDesk } from "@/lib/data";
import { filterTrades, readFilter, toCsv } from "@/lib/journal";

export async function GET(request: Request) {
  const sp = Object.fromEntries(new URL(request.url).searchParams);
  const desk = await getDesk(new Date());
  const csv = toCsv(filterTrades(desk.trades, readFilter(sp)));
  const day = new Date().toISOString().slice(0, 10);
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="journal-${day}.csv"`,
      "cache-control": "no-store",
    },
  });
}
