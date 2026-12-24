# Research brief: bank account and card sign-up bonuses for a California resident (today is 2026-12-20)

You are one of several researchers. Do ONLY your slice (given in your prompt). Others cover the rest.

## Hard rules
- NEVER make up a deal or a number. Every deal must come from a page you actually fetched today. If a number is unclear, leave it null and say so in verify_note.
- Personal accounts only. No business accounts. No brokerage/investment accounts. No premium cards.
- Bank/credit union deals must be open to a California resident (nationwide online sign-up, or California branches/membership open to CA residents). Note membership requirements in eligibility_note.
- Bank deals: include any bonus of $100 or more (checking or savings). Put smaller ones in "skipped".
- Card deals: $0 annual fee, bonus $150 to $300 cash/points value, spend requirement $1,000 or less.
- Never record logins, account numbers, card numbers, SSNs or personal info.

## How to fetch
- Use the WebFetch tool if you have it; otherwise `curl -sL --max-time 25 -A "Mozilla/5.0" URL` in Bash (an HTTPS proxy is pre-configured; don't disable TLS).
- Allowed hosts include www.doctorofcredit.com, www.nerdwallet.com, www.chase.com, account.chase.com, creditcards.chase.com, www.bankofamerica.com, promotions.bankofamerica.com, www.wellsfargo.com, creditcards.wellsfargo.com, accountoffers.wellsfargo.com, www.citi.com, banking.citi.com, www.usbank.com, www.pnc.com, www.capitalone.com, www.discover.com. Other hosts are probably blocked ("Host not in allowlist" / 403 from proxy). When a bank's own page is blocked, use the Doctor of Credit post as the source, set verified=false, and list the bank's offer URL + hostname under "blocked_urls" so it can be checked later.
- Doctor of Credit's "at a glance" boxes can have stale dates; prefer the post's update notes and the bank's own page.
- Doctor of Credit's main list: https://www.doctorofcredit.com/best-bank-account-bonuses/ (also state-specific sections, and search: https://www.doctorofcredit.com/?s=california ).

## Output
Write ONE JSON file to the path in your prompt:
{
  "slice": "...",
  "deals": [ {
    "id": "kebab-case-slug, e.g. chase-total-checking-400",
    "kind": "bank" | "card",
    "institution": "Short bank name, e.g. Chase, Wells Fargo, Golden 1 Credit Union",
    "product": "Account/card name",
    "bonus_amount": 400,               // headline bonus in dollars (lowest tier if tiered; describe tiers in requirements)
    "req_type": "direct_deposit" | "new_money" | "spend" | "activity",
    "dd_amount": 1000,                 // total direct deposits needed (direct_deposit), else null
    "deposit_amount": null,            // new money to deposit/hold (new_money), else null
    "hold_days": null,                 // days the money must stay (new_money), else null
    "spend_amount": null,              // card spend needed (card), else null
    "days_to_complete": 90,
    "eligibility_months": 24,          // once-per rule if stated, else null
    "requirements": "Plain-English steps incl. tiers, debit-card or other activity needs",
    "eligibility_note": "Who can't get it (existing customers, lookback, membership, CA branch only, ...)",
    "monthly_fee_note": "Fee and how to waive it",
    "annual_fee": 0,                   // cards only
    "availability": "Nationwide online / California branches / ...",
    "expires_on": "YYYY-MM-DD" or null,
    "source_url": "the bank's own offer page if you fetched it, else the DoC post URL",
    "doc_url": "Doctor of Credit post URL if used, else null",
    "last_checked": "2026-12-20",
    "verified": true/false,            // true ONLY if you read the terms on the bank's own page today
    "verify_note": "What you confirmed where, and what you could not",
    "payout_days": 60,                 // from the terms if stated, else your estimate (say 'estimate' in payout_note)
    "payout_from": "requirement" | "window_end",
    "payout_note": "..."
  } ],
  "skipped": [ {"institution": "...", "why": "..."} ],
  "blocked_urls": [ {"institution": "...", "url": "...", "host": "..."} ],
  "notes": "anything the coordinator should know"
}
Keep your final reply short: number of deals found, file path, and any problems.
