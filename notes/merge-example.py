import json, glob, copy, os
R = 'research/'  # folder with the research helpers' JSON files
src = {}
for f in sorted(glob.glob(R + '[a-g]-*.json')):
    for d in json.load(open(f))['deals']:
        src[(os.path.basename(f)[0], d['id'])] = d

def get(letter, i, **over):
    d = copy.deepcopy(src[(letter, i)])
    d.update(over)
    return d

def tiers(base, rows, group, field):
    out = []
    for bonus, amt in rows:
        d = copy.deepcopy(base)
        d['id'] = f"{base['id'].rsplit('-', 0)[0]}-t{bonus}"
        d['bonus_amount'] = bonus
        d[field] = amt
        d['product'] = f"{base['product']} (${bonus:,} option)"
        d['excl_group'] = group
        out.append(d)
    return out

NAMES = {'Axos Bank': 'Axos', 'BMO Bank': 'BMO', 'Fifth Third Bank': 'Fifth Third', 'Columbia Bank (formerly Umpqua)': 'Columbia Bank',
         'Four Leaf Federal Credit Union': 'FourLeaf FCU', 'FourLeaf Federal Credit Union': 'FourLeaf FCU',
         'Farmers Insurance Federal Credit Union': 'Farmers Insurance FCU', 'First US Community Credit Union': 'First U.S. Community CU',
         'California Coast Credit Union': 'Cal Coast Credit Union', 'Commonwealth Central Credit Union': 'CommonWealth Central CU'}

deals = []
# --- big banks (bank pages) ---
deals.append(get('c', 'chase-total-checking-400', excl_group='chase-checking'))
deals += tiers(get('c', 'chase-total-checking-tiered-425-900'), [(425, 2500), (600, 5000), (900, 10000)], 'chase-checking', 'dd_amount')
deals.append(get('c', 'chase-checking-savings-combo-900', excl_group='chase-checking,chase-savings',
                 requirements=src[('c', 'chase-checking-savings-combo-900')]['requirements'] + ' The plan counts this as a savings bonus: it also needs at least one direct deposit of any amount.'))
deals += tiers(get('c', 'chase-savings-100-200'), [(100, 5000), (200, 10000)], 'chase-savings', 'deposit_amount')
deals.append(get('g', 'wells-fargo-everyday-checking-500', excl_group='wellsfargo-checking'))
deals.append(get('g', 'wells-fargo-premier-2500', excl_group='wellsfargo-checking'))
deals += tiers(get('g', 'us-bank-smartly-checking-450'), [(250, 2000), (350, 5000), (450, 8000)], 'usbank-checking', 'dd_amount')
deals += tiers(get('c', 'bank-of-america-advantage-100-500'), [(100, 2000), (300, 5000), (500, 10000)], 'bankofamerica-checking', 'dd_amount')
deals.append(get('c', 'citi-regular-checking-325', excl_group='citi-checking'))
deals += tiers(get('c', 'citi-checking-new-money-500-4000'), [(500, 30000), (2000, 200000)], 'citi-checking', 'deposit_amount')
deals += tiers(get('c', 'pnc-virtual-wallet-100-400'), [(100, 2000), (400, 5000)], 'pnc-checking', 'dd_amount')
deals.append(get('c', 'capital-one-360-checking-300', excl_group='capitalone-checking'))
deals.append(get('c', 'capital-one-360-checking-250-debit', excl_group='capitalone-checking'))
deals += tiers(get('c', 'capital-one-360-performance-savings-300-1500'), [(300, 20000), (750, 50000), (1500, 100000)], 'capitalone-savings', 'deposit_amount')
# --- California & regional banks ---
for i in ['bmo-checking-600', 'fifth-third-essential-checking-300', 'columbia-bank-ca-checking-250', 'california-bank-trust-gold-350',
          'california-bank-trust-money-market-350', 'hanmi-personal-checking-200']:
    deals.append(get('b', i))
deals += tiers(get('b', 'flagstar-ready-checking-400'), [(400, 1500), (500, 7500)], 'flagstar-checking', 'dd_amount')
deals.append(get('g', 'cibc-us-checking-200'))
# --- online banks & apps ---
sofi = get('e', 'sofi-checking-savings-150-500', expires_on='2026-12-30',
           verify_note=src[('e', 'sofi-checking-savings-150-500')]['verify_note'] + ' End date conflict: one NerdWallet read showed Dec 30, 2026, another Dec 31, 2027; the app uses the earlier date to be safe.')
deals += tiers(sofi, [(150, 1000), (500, 5000)], 'sofi-checking', 'dd_amount')
deals.append(get('a', 'axos-checking-300'))
deals.append(get('a', 'barclays-select-savings-400'))
deals.append(get('e', 'chime-checking-portal-390'))
deals.append(get('e', 'percapita-cash-account-300'))
deals.append(get('e', 'netspend-debit-account-200'))
deals += tiers(get('e', 'raisin-stack-125'), [(125, 25000), (250, 50000)], 'raisin-savings', 'deposit_amount')
deals.append(get('g', 'quorum-fcu-highmarq-savings'))
# --- credit unions ---
SKIP_CU = {'stanford-fcu-checking-620', 'orange-countys-cu-checking-100', 'affinity-fcu-referral-100', 'safe-1-cu-checking-200', 'compass-community-cu-checking-250'}
for (L, i), d in src.items():
    if L == 'd' and i not in SKIP_CU:
        deals.append(copy.deepcopy(d))
# --- cards ---
for (L, i), d in src.items():
    if L == 'f':
        deals.append(copy.deepcopy(d))

REGIONS = {'frontwave-cu-checking-600': 'sd', 'monterra-cu-checking-200': 'bay', 'california-cu-echecking-250': 'sd,la',
  'rogue-cu-myrewards-500': 'north', 'commonwealth-central-cu-checking-200': 'bay,central', 'cefcu-checking-225': 'bay',
  'cal-coast-cu-checking-150': 'sd,la', 'first-us-community-cu-checking-300': 'sac,bay', 'southland-cu-long-beach-checking-300': 'la',
  'keypoint-cu-checking-200': 'bay,sac,central,la', 'safe-cu-checking-300': 'sac,bay,north', 'foothill-cu-checking-200': 'la',
  'communityamerica-cu-cashback-checking-540': 'la,bay', 'navy-federal-checking-400': 'military'}
for d in deals:
    if d['id'] in REGIONS: d['regions'] = REGIONS[d['id']]
out = []
seen = set()
for d in deals:
    d['institution'] = NAMES.get(d['institution'], d['institution'])
    if d['id'] in seen: raise SystemExit('dup id ' + d['id'])
    seen.add(d['id'])
    if d.get('expires_on') and d['expires_on'] < '2026-12-21': raise SystemExit('expired ' + d['id'])
    if d['kind'] == 'card': d['annual_fee'] = 0
    if d.get('payout_from') not in ('requirement', 'window_end'): d['payout_from'] = 'requirement'
    d['slug'] = d.pop('id')
    out.append(d)

seed = {
    'version': 20261220,
    'researched_on': '2026-12-20',
    'how': "Researched 2026-12-20 for California residents: Doctor of Credit (best-bonus list of Dec 17, 2026, the California section and recent posts), NerdWallet's December 2026 bonus page, and the banks' own offer pages where they could be reached (Chase, Wells Fargo, U.S. Bank, Bank of America, Capital One and the card issuers). Deals marked not verified came from Doctor of Credit/NerdWallet only because the bank's site could not be reached from the research machine. Tiered offers are split into either/or options. Left out: business accounts, brokerage, referral-only and targeted offers, existing-customer-only offers, expired offers, and posts too old to trust.",
    'deals': out,
}
json.dump(seed, open('/home/user/bank-bonus-deals/seed/deals.json', 'w'), indent=1)
from collections import Counter
print(len(out), 'deals', Counter(d['kind'] for d in out), 'verified', sum(1 for d in out if d['verified']))
print('institutions', len({d['institution'] for d in out}))
