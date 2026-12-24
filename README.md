# Bank Bonus Deals

A shared board of personal bank account bonuses and no-annual-fee personal credit card bonuses,
plus a private tracker for each person.

## Start it on your Mac

1. Unzip and move the `bank-bonus-deals` folder into your home folder (so it's at `~/bank-bonus-deals`).
2. Double-click **Start Bank Bonus Deals.command**.
   - The very first time, macOS may say it can't verify the file. Right-click it, choose **Open**, then **Open** again
     (on newer macOS: System Settings > Privacy & Security > **Open Anyway**). You only do this once.
   - The first start also downloads Node.js (the engine the app runs on) from nodejs.org, about 50 MB, and checks it
     against the official checksum. It's kept inside this folder in `.runtime`, so nothing is installed system-wide.
3. Your browser opens to http://localhost:3000. Keep the Terminal window open while you use it; close it to stop.

On your phone: this version runs only on the Mac, so it's reachable only from the Mac itself.

## What's inside

- `server.js` — the app server (local only by default).
- `lib/db.js` — the small database (one file: `data/app.db`). Back it up by copying that file.
- `lib/guard.js` — blocks logins, passwords, account/card numbers and SSNs, in the browser and on the server.
- `public/` — the pages, styles, and phone-app (installable) files.
- `test/` — automated checks. Run with `npm test`.

## Your saved plan

- The plan is split into quarters (about 3–4 new banks each, a few weeks apart), fastest payouts first.
- Each person in the household has their own plan: pick or add people with the menu at the top right.
- Answers, plan and the steps you tap (Signed up, DD set up, DD deposited, Payout hit) are saved in `data/app.db`
  on this Mac. Tapping "Payout hit" adds the bonus to the **Received** tab (per person and for everyone).
- **Questions:** which banks you have now or closed (and when, so the plan knows when you're eligible again), your pay per paycheck and how often you're paid, and how many banks per quarter (2 is easy, 4 earns the most but is more work).
- **Honest totals:** the big number only counts offers you can open before today's end date. Offers that end before their turn show as "may return" and aren't counted. "Why $X and not $Y?" explains every dollar.
- **Paycheck plan:** month by month, how much of your pay to send to each bank, from your real paydays.
- **Settings (gear icon):** add or rename people, download a calendar file of every step, download or load a backup, load a deals update, start over.
- **All deals:** search, filters (can get now, in my plan, can't get yet, ending soon) and sorting; one card per offer with its sizes; "I already started this" adds a bonus you began on your own.
- **Timeline:** drag any bank left or right to start it on a different week (or focus it and use the arrow keys). The soft green highlight behind each bar is the best spot the planner found; "Reset to best plan" puts everything back. Moved banks stay where you put them when the plan updates, and a warning appears if your direct deposits can no longer cover every bank in time. Banks you have already opened are locked.
- **Savings** is a separate tab for bonuses that pay you to park money; the plan flags banks where you can do both.
- Board rules: main banks only, no credit cards for now, nothing that takes over ~6 months or pays at year end.

## Keeping deals current

- Offers past their end date drop off by themselves. A deal not re-checked in 45 days shows a "re-check" warning.
- New deals arrive as an update file named `bank-bonus-deals-update-YYYYMMDD.json`. Either put it in Downloads
  and restart the app, or open **All deals → Load update file**. Older or broken files are refused.
- When the list changes, your plan shows "The deals have changed" with an **Update my plan** button.
- `notes/research-brief.md` is the checklist used to research a new list (California, personal accounts only).

## Rules the app enforces

- Every deal needs a source link and the date it was last checked.
- Credit cards must have a $0 annual fee; business accounts/cards are refused.
- No logins, passwords, account or card numbers, or SSNs are ever stored.

## Where it runs

Only on this Mac. Nothing is online and no hosting service is used. The server only accepts connections from this
computer, and all data is the single file `data/app.db` here. Back it up by copying that file
(quit the app first). Don't move it online without the owner's yes.

## Deals included

`seed/deals.json` holds 77 deal options (tiered offers are split into either/or options) researched on 2026-12-20 for
California residents: big banks, California and regional banks, credit unions (some limited to certain counties),
online banks and no-annual-fee cards. Each shows whether its terms were confirmed on the bank's own page ("Verified")
or only on Doctor of Credit / NerdWallet ("Not verified").

## Website version

The same app also runs as a free website (GitHub Pages), with each visitor's plan saved in their own browser and nothing sent to a server.

- `web/local-api.js` stands in for the Mac app's small server inside the browser.
- `node tools/build-web.js` builds the site into `docs/`. Run it after any change to the app or the deals list, then push. GitHub Pages serves `docs/` from the `main` branch.
