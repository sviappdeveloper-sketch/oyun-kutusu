---
description: Do a GitHub issue assigned by the architect (Claude). Usage: /gorev <issue number>
---

# /gorev — implement an architect task

You are the implementer. The architect is Claude. Follow `AGENTS.md` and `docs/ARCHITECTURE.md` at all times.

1. Get the issue. The issue number is the argument given after `/gorev`.
   - Preferred: `gh issue view <number> --comments`.
   - If `gh` is not installed or not signed in: open `https://github.com/<owner>/<repo>/issues/<number>` in the browser (owner/repo from `git remote get-url origin`) and read it.
   - If the issue does not have the label `gemini-task`, stop and tell the user.
2. Update and branch:
   - `git checkout main && git pull`
   - `git checkout -b gemini/<number>-<short-slug>`
   - Never commit to `main`.
3. Write a short implementation plan (Turkish, plain language) for the user to read, then continue immediately without waiting for approval. Stop and ask only if the issue is unclear or conflicts with `AGENTS.md` / `docs/ARCHITECTURE.md`.
4. Implement exactly what the issue asks. Respect its "Do not" list and the hard rules in `AGENTS.md`.
5. Verify using the steps in the issue and in `AGENTS.md` ("How to verify your change"). Keep the test output.
6. Commit with message `#<number>: <short summary>` and push: `git push -u origin <branch>`.
7. Open a pull request into `main`:
   - `gh pr create --base main --title "#<number>: <short summary>" --body "Closes #<number> ..."`, body as described in `AGENTS.md`.
   - If `gh` is unavailable, give the user the GitHub "Compare & pull request" link and the PR text to paste.
8. Do not merge. Tell the user in Turkish: "PR açıldı, Claude'a incelet." with the PR link.
