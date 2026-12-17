// Reads a Goodreads book page and returns title, author, description, cover and rating.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const decode = (s: unknown) => String(s ?? "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\s+/g, " ").trim();

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { url } = await req.json();
    const m = /goodreads\.com\/(?:[a-z]{2}\/)?book\/show\/(\d+)/i.exec(String(url || ""));
    if (!m) return json({ error: "That isn't a Goodreads book link." }, 400);
    const link = "https://www.goodreads.com/book/show/" + m[1];
    const r = await fetch(link, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9" } });
    const html = await r.text();
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .map((x) => { try { return JSON.parse(x[1]); } catch { return null; } })
      .find((o) => o && o["@type"] === "Book");
    const meta = (p: string) => {
      const mm = new RegExp('<meta[^>]+(?:property|name)="' + p + '"[^>]+content="([^"]*)"', "i").exec(html);
      return mm ? decode(mm[1]) : "";
    };
    const title = decode(ld?.name || meta("og:title"));
    if (!title) return json({ error: "Couldn't read that Goodreads page." }, 502);
    const authors = Array.isArray(ld?.author) ? ld.author.map((a: { name?: string }) => a?.name).filter(Boolean).join(", ") : ld?.author?.name || "";
    // Full blurb: first from the page's embedded data, then from the visible description block, then the short preview text.
    const strip = (h: string) => decode(String(h || "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)));
    let full = "";
    const nd = /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/.exec(html);
    if (nd) {
      try {
        const st = JSON.parse(nd[1])?.props?.pageProps?.apolloState || {};
        for (const [k, v] of Object.entries(st) as [string, Record<string, unknown>][]) {
          if (!k.startsWith("Book:")) continue;
          const d = v?.description || v?.['description({"stripped":true})'];
          if (typeof d === "string" && d.length > full.length) full = d;
        }
      } catch { /* fall through */ }
    }
    if (!full) {
      const dm = /data-testid="description"[\s\S]*?<span class="Formatted">([\s\S]*?)<\/span>/.exec(html);
      if (dm) full = dm[1];
    }
    let description = full ? strip(full) : (meta("og:description") || meta("description"));
    if (description.length > 2900) description = description.slice(0, description.lastIndexOf(" ", 2890)) + "…";
    const rating = ld?.aggregateRating?.ratingValue != null ? Number(ld.aggregateRating.ratingValue) : null;
    const count = ld?.aggregateRating?.ratingCount != null ? Number(ld.aggregateRating.ratingCount) : null;
    return json({ title, author: decode(authors), description, rating, ratings_count: count, rating_source: "Goodreads", cover_url: String(ld?.image || meta("og:image") || ""), link });
  } catch (_e) {
    return json({ error: "Lookup failed. Try again, or type the title." }, 500);
  }
});
