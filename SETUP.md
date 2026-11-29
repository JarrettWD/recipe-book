# Family Recipe Book — Night 1, step by step

**Tonight's goal:** the beef stew from RecipeTin Eats is saved in your app and shows as a book page that flips on the tablet and reads well on your phone.

**Time:** about 2½–3 hours. Take breaks between parts — every part ends at a safe stopping point.

**How to read this guide**
- Do the steps in order. Don't skip ahead.
- **Do:** is what you click or type.
- **You should see:** tells you it worked.
- **If not:** what to try. If you're still stuck, copy the exact error message and paste it to Moose (me) or into Claude Code.
- Text in a grey box like `this` is something you type or copy exactly.
- Screens on websites change sometimes. If a button has a slightly different name, look for the closest match.

---

## Part 0 — Before you start (10 min)

You need four things. Check each one.

### 0.1 Node.js (the engine that runs the app on your laptop)
1. **Do:** Press the **Windows key**, type `cmd`, press **Enter**. A black window opens. This is the **terminal**.
2. **Do:** Type `node --version` and press **Enter**.
3. **You should see:** something like `v22.11.0`. Any number 20 or higher is fine.
4. **If not** (it says "not recognized"): go to **nodejs.org**, click the big **LTS** download button, run the installer, click **Next** on every screen, then **close and reopen** the terminal and try again.

### 0.2 Claude Code
1. **Do:** In the same terminal, type `claude --version` and press **Enter**.
2. **You should see:** a version number.
3. **If not:** type `npm install -g @anthropic-ai/claude-code` and press **Enter**. Wait for it to finish (1–2 minutes), close and reopen the terminal, and try `claude --version` again.

### 0.3 Accounts
- [ ] **Supabase** account (you have one from Big Bucks) — supabase.com
- [ ] **GitHub** account — github.com (optional tonight, needed next session)
- [ ] **Anthropic Console** account with a few dollars of credit — console.anthropic.com. $5 is plenty for testing; each recipe import costs a few cents at most.

### 0.4 Two files from Moose
Save both of these into your **Downloads** folder:
- `schema.sql`
- `SETUP.md` (this guide)

✅ **Stopping point.** Everything installed.

---

## Part 1 — Create the Supabase project (10 min)

Supabase is the online database that stores the recipes so every family device sees the same book.

1. **Do:** Open Chrome and go to **supabase.com**. Click **Sign in** (top right) and sign in.
2. **Do:** Click the green **New project** button.
3. **Do:** Fill in the form:
   - **Organization:** leave as is.
   - **Project name:** `recipe-book`
   - **Database Password:** click **Generate a password**, then click the **copy** icon and paste it into your password manager with the title "Supabase recipe-book database". You won't need it tonight, but don't lose it.
   - **Region:** choose **Canada (Central)**.
4. **Do:** Click **Create new project**.
5. **You should see:** a screen saying the project is being set up. **Wait 2–3 minutes** until it shows the project dashboard.

### 1.1 Copy your two project keys into Notepad
You'll need these in Part 4. They are safe to put in the app (the database rules protect your data).

1. **Do:** Press the **Windows key**, type `notepad`, press **Enter**. Keep Notepad open for the rest of tonight.
2. **Do:** Back in Supabase, click the **gear icon (Project Settings)** at the bottom of the left sidebar.
3. **Do:** Click **API** (it may be called **Data API** or **API Keys**).
4. **Do:** Find **Project URL** (looks like `https://abcdefgh.supabase.co`). Click copy, and paste it into Notepad on a line starting `URL:`.
5. **Do:** Find the **anon public** key (a very long string starting with `eyJ`, or a key starting with `sb_publishable_`). Copy it and paste it into Notepad on a line starting `ANON:`.
6. **Do:** Find your **Project ref** — the random letters in your Project URL between `https://` and `.supabase.co` (e.g. `abcdefgh`). Write it in Notepad on a line starting `REF:`.

### 1.2 Turn off email confirmation (family app — keeps sign-in simple)
1. **Do:** In the left sidebar click **Authentication** (the person icon).
2. **Do:** Click **Sign In / Providers** (or **Providers**), then click **Email**.
3. **Do:** Make sure **Enable Email provider** is ON, and turn **Confirm email** OFF. Click **Save**.

✅ **Stopping point.** Project created, keys in Notepad.

---

## Part 2 — Build the database (5 min)

1. **Do:** In the left sidebar click **SQL Editor** (the icon that looks like `>_`).
2. **Do:** Click **+ New query** (or the **+** button).
3. **Do:** Open **File Explorer → Downloads**, right-click `schema.sql` → **Open with → Notepad**.
4. **Do:** In that Notepad window press **Ctrl + A** (select all), then **Ctrl + C** (copy).
5. **Do:** Click inside the big empty editor in Supabase and press **Ctrl + V** (paste).
6. **Do:** Click the green **Run** button (bottom right), or press **Ctrl + Enter**.
7. **You should see:** "Success. No rows returned" at the bottom.
   - **If you see a warning** about "destructive operations" or "new tables", click **Run this query** to confirm.
   - **If you see a red error:** copy the whole error message and send it to Moose. Don't run it a second time until we fix it (running it twice causes "already exists" errors).
8. **Check:** Click **Table Editor** in the left sidebar.
   **You should see:** 12 tables (households, profiles, chapters, recipes, and so on). Click **chapters** — you should see 8 rows: Breakfast, Mains, Soups & Stews, etc.

✅ **Stopping point.** The database is ready.

---

## Part 3 — Get your Anthropic API key and store it safely (10 min)

The app uses Claude to read recipes. The key must live inside Supabase, never in the app itself, so nobody can see it.

1. **Do:** Go to **console.anthropic.com** and sign in.
2. **Do:** Click **API Keys** in the left menu, then **Create Key**. Name it `recipe-book`. Click **Create**.
3. **Do:** Click **Copy**. ⚠️ You can only see this key once.
4. **Do:** Go back to Supabase. Click **Edge Functions** in the left sidebar, then **Secrets** (it may be under **Project Settings → Edge Functions**).
5. **Do:** Click **Add new secret**:
   - **Name:** `ANTHROPIC_API_KEY` (exactly like that, capitals and underscores)
   - **Value:** paste the key
6. **Do:** Click **Save**.
7. **Do:** Also save the key in your password manager as "Anthropic recipe-book key". Do **not** paste it into Notepad or anywhere else.

✅ **Stopping point.** Key stored safely.

---

## Part 4 — Create the project folder and start Claude Code (10 min)

### 4.1 Make the folder
1. **Do:** Open **File Explorer**. Go to your **Documents** folder.
2. **Do:** If you already have a folder for your apps (e.g. where Big Bucks lives), open it. Otherwise right-click → **New → Folder**, name it `Apps`, and open it.
3. **Do:** Inside it, right-click → **New → Folder**, name it `recipe-book`.
4. **Do:** Copy `schema.sql` and `SETUP.md` from **Downloads** into this new `recipe-book` folder.

### 4.2 Open a terminal in that folder
1. **Do:** Click inside the `recipe-book` folder in File Explorer so you're looking at its contents.
2. **Do:** Click the **address bar** at the top (where it shows the folder path), type `cmd`, and press **Enter**.
3. **You should see:** a black terminal window whose last line ends in `\recipe-book>`.

### 4.3 Start Claude Code
1. **Do:** Type `claude` and press **Enter**.
2. **You should see:** Claude Code start up. If it asks whether you trust this folder, choose **Yes**.
3. **If it asks you to log in:** follow the prompts. It opens a browser to sign in.

✅ **Stopping point.** Claude Code is running in the right folder.

---

## Part 5 — Give Claude Code the build instructions (1–1½ hours, mostly waiting)

### 5.1 Fill in your keys
Copy the whole prompt below into Notepad first, and replace the three placeholders with the values from your Notepad notes:
- `PASTE_URL_HERE` → your Project URL
- `PASTE_ANON_KEY_HERE` → your anon key
- `PASTE_REF_HERE` → your project ref

### 5.2 Paste the prompt into Claude Code
Click into the Claude Code window, paste (**right-click** pastes in the terminal, or **Ctrl + V**), and press **Enter**.

```
I'm a beginner. Please explain what you're doing in plain language as you go, and when I need to do something myself (click something, approve something, open a browser), give me exact step-by-step instructions and wait for me to confirm.

Build Phase 1, night 1 of my Family Recipe Book PWA in this folder. The Supabase database is already set up: read schema.sql first so you understand the tables. Do not run schema.sql again.

My Supabase details:
- Project URL: PASTE_URL_HERE
- Anon key: PASTE_ANON_KEY_HERE
- Project ref: PASTE_REF_HERE
- The Anthropic API key is already saved as a Supabase Edge Function secret named ANTHROPIC_API_KEY. Never put it in the front-end code.

Stack: React + Vite + TypeScript, Tailwind, @supabase/supabase-js, vite-plugin-pwa, and page-flip (StPageFlip). Fonts: Fraunces (headings) and Inter (body). Colours: paper #FBF6EC, ink #2A211C, accent #A4471F, cook button #C2603A.

Tonight's scope only:
1. Sign up / sign in with email and password using Supabase Auth (email confirmation is turned off). Put the URL and anon key in .env.local as VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, and make sure .env.local is in .gitignore.
2. A Supabase Edge Function called extract-recipe (Deno). It takes {url}, fetches the page, and first looks for schema.org Recipe JSON-LD. If there isn't any, it sends the page text to the Claude API (model claude-sonnet-5-5, key from the ANTHROPIC_API_KEY secret) and asks for JSON. Return this shape: {title, servings, prep_min, cook_min, total_min, ingredients:[{qty,unit,item,prep}], steps:[{n,text,timer_sec}], suggested_chapter, tags, serving_suggestions}. Method steps must be rewritten in our own words, not copied word for word. Return the result; don't save it yet. Deploy it with npx supabase (walk me through the login step by step).
3. An Import screen: paste a URL, call the function, show a review form with editable fields and the original link beside it, and a chapter picker. Save inserts into recipes and recipe_sources with my household_id.
4. A Book view in the "Display mode" design: one recipe per page rendered from the recipes row (chapter label, title, meta strip of serves/prep/cook/total, ingredients, numbered method, Family notes box, chapter tabs). Use page-flip for page turns.
5. A "Start cooking" button that opens a simple scrolling cook view (large text, Wake Lock to keep the screen on). Timers and alarms come later.

Phone and tablet are both first-class. Build mobile-first with CSS breakpoints by screen width, not by device:
- Phone portrait: single page, swipe sideways to turn, the page content scrolls vertically, chapter tabs become a horizontal strip of chips under the header, ingredients in one column, a sticky "Start cooking" button at the bottom.
- Tablet portrait: single large page with flip. Tablet landscape: two-page spread with chapter tabs down the right edge.
- Never shrink text to fit. Touch targets at least 44 px. Check every screen at 390 px and 1280 px wide.

Keep features as separate route modules (/book, /import, /cook/:id) so more can be added later. Use git and commit after each working step with a clear message.

When everything works, tell me exactly how to start the app and open it on my phone and tablet. Ask me before adding anything outside this scope.
```

### 5.3 While Claude Code works
- It will ask permission before running commands or creating files. Read each request; for normal things (creating files, `npm install`, `git commit`) choose **Yes**. If you're unsure what something does, type: `What does that do? Explain simply.`
- **The Supabase login step:** when it runs `npx supabase login`, a browser window opens. Click **Authorize**, then go back to the terminal.
- If anything fails, Claude Code usually fixes it itself. If it gets stuck going in circles, type: `Stop. Explain the problem in plain language and give me the options.`
- Expect this part to take 45–90 minutes. It's fine to step away while it works and check back.

✅ **Stopping point.** Claude Code says the build is done and the function is deployed.

---

## Part 6 — Start the app and sign up (10 min)

1. **Do:** If Claude Code is still running in the terminal, you can ask it: `Start the app for me so I can open it on my phone and tablet.` Or open a **second** terminal in the folder (Part 4.2) and type:
   `npm run dev -- --host`
2. **You should see:** lines like:
   ```
   ➜  Local:   http://localhost:5173/
   ➜  Network: http://192.168.1.23:5173/
   ```
   Write the **Network** address in Notepad.
3. **If Windows asks** "Allow Node.js on private networks?" — click **Allow**. (This lets your phone and tablet reach it.)
4. **Do:** In Chrome on the laptop, go to `http://localhost:5173`.
5. **Do:** Click **Sign up**. Use your email and a new password (save it in your password manager).
6. **You should see:** the app say you're signed in. Importing will **not** work yet — that's expected, because you're not linked to the family book yet. That's the next part.

---

## Part 7 — Make yourself the owner of the book (5 min)

1. **Do:** In Supabase go to **SQL Editor → + New query**.
2. **Do:** Paste this, and replace `YOUR_EMAIL_HERE` with the email you just signed up with (keep the single quotes):
   ```sql
   insert into profiles (id, household_id, display_name, role)
   select u.id, (select id from households limit 1), 'JD', 'owner'
   from auth.users u where u.email = 'YOUR_EMAIL_HERE';
   ```
3. **Do:** Click **Run**.
4. **You should see:** "Success. 1 row affected" (or "1 row inserted").
   - **If it says 0 rows:** the email doesn't exactly match. Check **Authentication → Users** to see the exact email, fix it, and run again.
5. **Do:** Go back to the app in Chrome and refresh the page (**F5**).

✅ **Stopping point.** You own the book.

---

## Part 8 — Import the beef stew (10 min)

1. **Do:** In the app, go to **Import**.
2. **Do:** Paste: `https://www.recipetineats.com/beef-stew/` and click the import button.
3. **You should see:** after 5–20 seconds, a review form filled with the title, times, ingredients and steps.
4. **Do:** Check the quantities against the website. Pick the chapter **Soups & Stews**. Click **Save**.
5. **Do:** Open the **Book** and find the beef stew page.
6. **If the import fails:** ask Claude Code: `The import failed with this message: [paste it]. Please check the Edge Function logs and fix it.`

---

## Part 9 — Test on the tablet and your phone (15 min)

The laptop, tablet and phone must all be on your **home Wi-Fi**.

1. **Do:** On the Galaxy tablet, open **Chrome** and type the **Network** address from Notepad (e.g. `http://192.168.1.23:5173`). Sign in.
2. **Check on the tablet:**
   - [ ] Holding it **upright:** one big page, the corner flip works.
   - [ ] Turned **sideways:** a two-page spread with chapter tabs on the right.
   - [ ] **Start cooking** opens the cook view and the screen stays on.
3. **Do:** On your **S26**, open Chrome and go to the same address. Sign in.
4. **Check on the phone:**
   - [ ] One page at a time; swiping sideways turns the page.
   - [ ] You can scroll down to read the whole method.
   - [ ] Chapter buttons show as a strip across the top.
   - [ ] Text is easy to read without zooming.
   - [ ] **Start cooking** button stays at the bottom.
5. **Do:** Write down anything that looks off in Notepad. We'll fix it next session.

**If the tablet or phone can't open the address:**
- Check they're on the same Wi-Fi as the laptop (not mobile data).
- Make sure `npm run dev -- --host` is still running in the terminal.
- Windows Firewall may be blocking it: press Windows key, type `firewall`, open **Allow an app through Windows Firewall**, find **Node.js**, tick **Private**, click **OK**.

---

## Part 10 — Save your work and stop for the night (5 min)

1. **Do:** In Claude Code, type: `Commit everything with a message describing tonight's work.`
2. **Do:** To stop the app, click into the terminal running it and press **Ctrl + C**.
3. **Do:** To leave Claude Code, type `/exit`.

🎉 **Done for tonight** when the beef stew is saved, looks like the mockup, flips on the tablet, and reads comfortably on your phone.

**Next session:** put the app online (Vercel) so it works away from home Wi-Fi, install it on the tablet's home screen, add the Edit + History screen, and import 9 more test recipes.

---

## Quick help

| Problem | What to do |
| --- | --- |
| "command not found" / "not recognized" | Close and reopen the terminal. If still failing, redo Part 0. |
| Claude Code stops responding | Press **Esc**, then type what you want again. |
| You closed the terminal by accident | Reopen it in the folder (Part 4.2) and type `claude` again. It picks up from your files. |
| Page is blank in the browser | Look at the terminal for red text, copy it, and paste it into Claude Code. |
| Something in Supabase looks different from this guide | Look for the closest matching button name, or send Moose a screenshot. |
