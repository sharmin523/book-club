# Book club app

A small web app book clubs can save to their Home Screen. Anyone can start a club and becomes its admin. They share the club's invite link, approve the people who ask to join, and can make other members admins. Then the host posts 2–4 books and a few dates, everyone votes, and the winner is picked automatically. Before the meeting each member rates the book (0–5, decimals fine, or DNF) and records a voice note or video. Takes stay sealed in the database until the host reveals them, so not even the admin or host can peek.

It's plain HTML, CSS and JavaScript with no build step. The backend is [Supabase](https://supabase.com) (free tier), and you can host it on Vercel or Netlify.

## 1. Set up Supabase (about 5 minutes)

1. Create a free project at supabase.com.
2. Open **SQL Editor → New query**, paste in all of `supabase/schema.sql`, and click **Run**. This creates the tables, the rules that keep takes sealed, and a private storage bucket called `takes` for voice and video files.
3. Go to **Project Settings → API** and copy the **Project URL** and the **anon public** key.
4. Open `config.js` and paste them in. (The anon key is meant to be public; the database rules protect the data.)
5. Go to **Authentication → URL Configuration** and set **Site URL** to your app's address once you've deployed it (step 2). That makes confirmation and password-reset emails link back to the app.
6. Optional: under **Authentication → Providers → Email**, turn off **Confirm email** if you don't want new members to click a confirmation link before signing in.

## 2. Put it online

**Netlify:** go to app.netlify.com → **Add new site → Deploy manually** and drag this whole folder onto the page. You get a link like `https://your-club.netlify.app`.

**Vercel:** push this folder to a GitHub repo, then **Add New → Project** on vercel.com and import it. Leave the framework preset as "Other"; there's no build command.

Then go back to Supabase step 5 and paste in the link.

## 3. Start a club

Open the link, create an account, and type a club name under **Start a new club**. You're its admin. In the **Admin** section, tap **Share link** to send the club's invite link to your group chat. People who open it sign up and ask to join; they appear under **Requests to join** for any admin to approve. Admins can make other members admins, and **Reset link** makes a new invite link if the old one gets around.

One account can be in several clubs; tap the club name at the top to switch.

## 4. Add it to the Home Screen
 On iPhone they open it in Safari, tap **Share → Add to Home Screen**. On Android, Chrome offers **Install app** (the app also shows a reminder). It then opens full screen with its own icon, like a regular app.

## How a round works

1. **Admin** picks the host (Admin → Next host). Whoever creates the club starts as host.
2. **Host** adds 2–4 books. Paste a Goodreads link or type a title, tap **Find**, and pick the match. Title, author, cover, a short description and a public rating fill in from Google Books and Open Library. (Goodreads has no public API, so the Goodreads rating itself can't be pulled in; the Goodreads link is still kept for members to tap.) Then tap up to 4 dates on the calendar and set a time for each, and **Open voting**.
3. **Members** pick one book and every date they can make.
4. **Host** taps **End voting**. The book with the most votes wins (ties go to the one listed first), and the date the most people can make wins (ties go to the earliest).
5. **Members** rate it and record a voice note in the app, upload a voice memo, or record a video. Takes are sealed.
6. After the meeting the **host** taps **Reveal reviews**. Everyone sees the average, the spread and each person's recording. Past books stay browsable.

## Notes

- Voice and video files can be up to 50 MB each. Supabase's free tier includes 1 GB of file storage, which fits hundreds of short takes; old ones can be deleted from **Storage → takes** if you ever need room.
- Videos recorded on iPhone may not play in Chrome on Windows/Android (Apple's video format). They play fine on iPhones, iPads and Macs.
- After changing files, redeploy. The app checks the network first, so people get the new version the next time they open it.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page |
| `styles.css` | The foil-sticker look |
| `app.js` | Everything the app does |
| `config.js` | Your Supabase URL and key |
| `manifest.webmanifest`, `sw.js`, `icons/` | What makes it installable on the Home Screen |
| `supabase/schema.sql` | Database, security rules and storage |
| `netlify.toml`, `vercel.json` | Hosting settings |
