# Build your team's profile

Start with your team's answers, not fictional standards. Each file below asks
questions about decisions CritCheck needs to understand. Replace the
questions with agreed guidance; leave unknowns undecided rather than inventing
rules. You can start with a few decisions and expand later.

| File | Questions about |
|---|---|
| [review-standards.md](review-standards.md) | Users, critical tasks, review priorities, shared patterns, and platform-owned behavior |
| [writing-guidelines.md](writing-guidelines.md) | Voice, copy conventions, errors, and any AI surfaces |
| [glossary.md](glossary.md) | Product terms, status labels, and date/time formats |
| [examples.md](examples.md) | Feedback your team finds useful, and feedback to avoid |
| [sources.md](sources.md) | Where decisions come from and who maintains them |

For private team material, copy this folder to `team-profile.local/` first.
CritCheck prefers that Git-ignored folder when it exists.

You can paste this into Claude Code:

```text
Help us build our CritCheck team profile using the questions in team-profile/.
Work in team-profile.local/. Ask one section at a time and use our existing
guidelines where available. Draft only decisions supported by our answers or
sources; leave unresolved points open. Keep authoritative false until our
profile owner approves the completed profile.
```

In `profile.json`, fill in the team name and profile owner. Keep `status` as
`draft` and `authoritative` as `false` while working. Questions are setup
prompts, not review rules. Without approved guidance, reviews use the generic
evidence-based method.

See [the setup and approval guide](../docs/team-profile.md). If you have
prepared Figma comments, [the comment workflow](../docs/mining-figma-comments.md)
and `/build-team-profile` can help draft answers with evidence. The questions also
work on their own, without a comment export.
