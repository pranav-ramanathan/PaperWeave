# PaperWeave engineering workflow

Use the pstack `poteto-mode` skill by default for engineering work in this repository. Read its `SKILL.md`, `CODEX.md`, and the playbook for the task. If the skill or its guidance is unavailable, say so and follow the workflow below and the repository's verification instructions.

State what the user should observe and what evidence would show it. Trace an issue before choosing a fix. Use the smallest experiment that can distinguish plausible causes, and keep each change independently reviewable. Use [Ponytail](.claude/skills/ponytail/SKILL.md) for implementation simplicity. Use [Be Delusional](.agents/skills/be-delusional/SKILL.md) when asked to rethink the target or explore a substantially better approach.

Use the real product surface to prove visible behavior and its saved result. Keep a focused regression for the cause and preserve broader correctness checks. Review independently before shipping. Give parallel writers isolated worktrees and allocate shared infrastructure centrally.

For Pages, read [the round handoff](docs/pages/handoff/FEEL-ROUND.md), then the [Pages agent rules](docs/pages/AGENT-RULES.md) in the order the handoff specifies. Use [verify-paperweave-pages](.agents/skills/verify-paperweave-pages/SKILL.md) to choose and run the proof. The round's merge, approval, private-paper, and test rules govern where they differ from a pstack playbook.
