# Engine first-timer settled repairs

Use this exception for a stalled, substantive PR in `neomjs/neo` whose author has
zero previously merged public PRs in the `neomjs` organization. Confirm standing
against live merge records. An author may ask for help sooner under the ordinary
scoped-consent route.

1. Find the latest material handback that names a settled repair and gives the
   author an action they can take. Allow 24 hours for the author to act.
   Maintainer review, CI, or integration waits and repeated requests add no
   author-side time. Reassess a new author revision. A mechanical base refresh
   preserves the clock when the exact handback still applies on the new head.
2. Before pushing, verify the live head and fork edit access. Use a head-checked
   fast-forward route. An active author reply or question, agreed return date,
   opt-out, or hold bars the timed repair. Keep new intent, API or design
   decisions with the author. Use ordinary intake for invalid or wholly
   insubstantial submissions.
3. Apply only the named repair. Run its validation, preserve the original PR
   and contributor commits, and hand back with `git pull --ff-only`. Prefer a
   repairer from a different family to the first reviewer so that reviewer
   can retain the follow-up under
   [the independence rule](./cross-family-mandate.md).

## Timed assistance receipt

After a verified push, post one standalone comment marker on that PR:

`<!-- neo-assistance:v1 {"kind":"push","head":"<result-full-sha>","previousHead":"<prior-full-sha>","operation":"content-repair"} -->`

In the visible comment, name the 24-hour basis and link the exact handback
review or comment. Record its timestamp, scope, eligibility and opt-out check,
old and new heads, and validation. GitHub supplies the writer and timestamp.
Consent-based pushes use the [consent fields](./pull-request-workflow.md#assistance-record-wire).
Review the exception at the finite pilot closeout.
