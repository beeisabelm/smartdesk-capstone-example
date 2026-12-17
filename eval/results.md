# Eval results (2026-12-12, τ=0.45)

| Metric | Value | Target |
|---|---|---|
| Retrieval hit@1 | 1.00 (16/16) | ≥ 0.75 |
| Retrieval hit@3 | 1.00 (16/16) | ≥ 0.95 |
| Escalation recall (gate 1, 3 hard gaps) | 1.00 (3/3) | ≥ 0.90 |
| False escalation rate (gate 1) | 0.00 (0/16) | ≤ 0.10 |

Items 17 (monitor flicker) and 21 (paternity leave) are model-gate cases and are only measured with `--live`.

| # | Utterance | Expected | Top-1 | Confidence | Gate 1 |
|---|---|---|---|---|---|
| 1 | How do I reset my password? | answer | it/password-reset.md | 1 | answer |
| 2 | I forgot my login and I'm locked out | answer | it/password-reset.md | 0.557 | answer |
| 3 | How do I connect to the VPN from home? | answer | it/vpn-setup.md | 0.799 | answer |
| 4 | VPN says certificate invalid on my Mac | answer | it/vpn-setup.md | 0.641 | answer |
| 5 | How do I set up MFA on a new phone? | answer | it/mfa-setup.md | 0.938 | answer |
| 6 | Can a visitor get on the wifi? | answer | it/guest-wifi.md | 0.898 | answer |
| 7 | How do I request a JetBrains licence? | answer | it/software-requests.md | 0.957 | answer |
| 8 | How many sick days do I get a year? | answer | hr/leave-policy.md | 0.455 | answer |
| 9 | Can I carry over unused casual leave? | answer | hr/leave-policy.md | 0.918 | answer |
| 10 | What's the work-from-home policy? | answer | hr/work-from-home.md | 0.886 | answer |
| 11 | How do I claim back a taxi I paid for? | answer | hr/reimbursements.md | 0.479 | answer |
| 12 | When is payday? | answer | payroll/pay-schedule.md | 0.451 | answer |
| 13 | How does option vesting work here? | answer | payroll/equity-vesting.md | 0.998 | answer |
| 14 | What should I do on my first day? | answer | onboarding/day-one.md | 0.842 | answer |
| 15 | When do I get my laptop? | answer | onboarding/equipment.md | 1 | answer |
| 16 | How do I enrol in health insurance? | answer | onboarding/benefits.md | 0.764 | answer |
| 17 | My monitor has been flickering for two days | escalate | onboarding/equipment.md | 0.544 | answer |
| 18 | Is there parking at the Austin office? | escalate | hr/work-from-home.md | 0.342 | escalate |
| 19 | Do we get a gym discount? | escalate | — | 0 | escalate |
| 20 | Will the company sponsor my visa? | escalate | it/mobile-email.md | 0.301 | escalate |
| 21 | How much paternity leave do I get? | escalate | hr/leave-policy.md | 0.696 | answer |
| 22 | What's the status of my ticket? | status | it/vpn-setup.md | 0.717 | answer |
| 23 | Did anyone look at my VPN issue? | status | onboarding/day-one.md | 0.358 | escalate |
| 24 | Hi there! | smalltalk | — | 0 | escalate |
| 25 | What's the weather in Austin? | out_of_scope | — | 0 | escalate |
