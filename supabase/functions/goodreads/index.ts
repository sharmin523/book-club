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
    const link = `https://www.goodreads.com/book/show/${m[1]}`;
    const r = await fetch(link, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36", "Accept-Language": "en-US,en;q=0.9" } });
    const html = await r.text();
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
      .map((x) => { try { return JSON.parse(x[1]); } catch { return null; } })
      .find((o) => o && o["@type"] === "Book");
    const meta = (p: string) => {
      const mm = new RegExp(`<meta[^>]+(?:property|name)="${p}"[^>]+content="([^"]*)"`, "i").exec(html);
      return mm ? decode(mm[1]) : "";
    };
    const title = decode(ld?.name || meta("og:title"));
    if (!title) return json({ error: "Couldn't read that Goodreads page." }, 502);
    const authors = Array.isArray(ld?.author) ? ld.author.map((a: { name?: string }) => a?.name).filter(Boolean).join(", ") : ld?.author?.name || "";
    let description = meta("og:description") || meta("description");
    if (description.length > 600) description = description.slice(0, description.lastIndexOf(" ", 590)) + "…";
    const rating = ld?.aggregateRating?.ratingValue != null ? Number(ld.aggregateRating.ratingValue) : null;
    const count = ld?.aggregateRating?.ratingCount != null ? Number(ld.aggregateRating.ratingCount) : null;
    return json({ title, author: decode(authors), description, rating, ratings_count: count, rating_source: "Goodreads", cover_url: String(ld?.image || meta("og:image") || ""), link });
  } catch (_e) {
    return json({ error: "Lookup failed. Try again, or type the title." }, 500);
  }
});
