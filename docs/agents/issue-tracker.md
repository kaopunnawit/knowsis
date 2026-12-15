# Issue tracker: GitHub

Issues and specs for this repo live as GitHub issues. Use the `gh` CLI for all operations.

## Conventions

- **Create an issue**: `gh issue create --title "..." --body "..."`. Use a heredoc for multi-line bodies.
- **Read an issue**: `gh issue view <number> --json number,title,body,labels,comments`.
- **List issues**: `gh issue list --state open --json number,title,body,labels,comments --jq '[.[] | {number, title, body, labels: [.labels[].name], comments: [.comments[].body]}]'` with appropriate `--label` and `--state` filters.
- **Make an issue a sub-issue of a parent**: `gh issue create --parent <parent> ...`, or `gh issue edit <parent> --add-sub-issue <child>` afterwards (`gh` 2.94+). Older `gh`: `gh api --method POST repos/<owner>/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<child-db-id>` (database id, as in **Blocking** below). Without sub-issues, put `Part of #<parent>` at the top of the child body.
- **Comment on an issue**: `gh issue comment <number> --body "..."`
- **Apply / remove labels**: `gh issue edit <number> --add-label "..."` / `--remove-label "..."`
- **Close**: `gh issue close <number> --comment "..."`

Infer the repo from `git remote -v`; `gh` does this automatically when run inside a clone.

## Pull requests as a triage surface

**PRs as a request surface: no.** _(Set to `yes` if this repo treats external PRs as feature requests; `/triage` reads this flag.)_

When set to `yes`, PRs run through the same labels and states as issues, using the `gh pr` equivalents:

- **Read a PR**: `gh pr view <number> --comments` and `gh pr diff <number>` for the diff.
- **List external PRs for triage**: `gh api --paginate 'repos/{owner}/{repo}/pulls?state=open' --jq '.[] | select(.author_association | IN("OWNER","MEMBER","COLLABORATOR") | not) | {number, title, author: .user.login, author_association, labels: [.labels[].name]}'`.
- **Comment / label / close**: `gh pr comment`, `gh pr edit --add-label`/`--remove-label`, `gh pr close`.

GitHub shares one number space across issues and PRs, so a bare `#42` may be either: resolve with `gh pr view 42` and fall back to `gh issue view 42`.

## When a skill says "publish to the issue tracker"

Create a GitHub issue.

## When a skill says "fetch the relevant ticket"

Read it as in **Read an issue** above.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a single issue with **child** issues as tickets.

- **Map**: a single issue labelled `wayfinder:map`, holding the Notes / Decisions-so-far / Fog body. `gh issue create --label wayfinder:map`.
- **Child ticket**: an issue linked to the map as a GitHub sub-issue (see **Make an issue a sub-issue of a parent**). Where sub-issues aren't enabled, add the child to a task list in the map body and put `Part of #<map>` at the top of the child body. Labels: `wayfinder:<type>` (`research`/`prototype`/`grilling`/`task`). Once claimed, the ticket is assigned to the driving dev.
- **Blocking**: GitHub's **native issue dependencies**, the canonical, UI-visible representation. Add an edge with `gh api --method POST repos/<owner>/<repo>/issues/<child>/dependencies/blocked_by -F issue_id=<blocker-db-id>`, where `<blocker-db-id>` is the blocker's numeric **database id** (`gh api repos/<owner>/<repo>/issues/<n> --jq .id`, _not_ the `#number` or `node_id`). GitHub reports `issue_dependencies_summary.blocked_by` (open blockers only, the live gate). Where dependencies aren't available, fall back to a `Blocked by: #<n>, #<n>` line at the top of the child body. A ticket is unblocked when every blocker is closed.
- **Frontier query**: list the map's open children (`gh issue list --state open`, scoped to the map's sub-issues / task list), drop any with an open blocker (`issue_dependencies_summary.blocked_by > 0`, or an open issue in the `Blocked by` line) or an assignee; first in map order wins.
- **Claim**: `gh issue edit <n> --add-assignee @me`, the session's first write.
- **Resolve**: `gh issue comment <n> --body "<answer>"`, then `gh issue close <n>`, then append a context pointer (gist + link) to the map's Decisions-so-far.

## This repo

- Repository: KAOPUNnawit/knowsis.
- Besides the triage labels, every ticket carries one machine label: `mac-ok` (no GPU needed) or `pc-only` (needs the RX 9070 XT PC).
- Specs carry the `spec` label; the pitch work sits in the milestone "Pitch MVP (13 Dec)".

## Share requests

A student asks to be listed on the Examples screen with the "Share study material" form (`.github/ISSUE_TEMPLATE/share.yml`). The Studio links to it after a publish and from "Shared by students". Nothing is listed until the owner does these steps:

1. Open the request and its page link (and its PDF link, if it has one). Check that the page opens, matches its kind and title, and shows no patient or personal details. If not, say so in the request and stop.
2. Add an entry to `shared` in `data/gallery.json`. Each form field, shown in the request under its label, becomes one entry field:

   | Form field (label, `id`) | Entry field |
   | --- | --- |
   | Link to the page (`page-link`) | `url` |
   | Link to a PDF of it (optional) (`pdf-link`) | `pdf`; leave it out when the field is empty (the request then shows `_No response_`) |
   | Kind (`kind`) | `kind`, as the lower-case word: `handout`, `deck`, `case`, `game` or `flashcard` (the form's "Flashcards" is `flashcard`) |
   | Title (`entry-title`) | `title` |
   | One line about it (`entry-line`) | `line` |
   | Course (`course`) | `course` |
   | Year and semester (`term`) | `term` |
   | Name to show (`shown-name`) | `by`, at most 60 characters |

   Then add an `id` (lower-case letters, digits and hyphens) and `added`, today's date as `2026-12-14`.
3. Run `pnpm build:gallery <id>` (it needs the network and Playwright's Chromium) and commit the new `apps/web/public/gallery/<id>.jpg`.
4. Run `pnpm check` before you push. The Studio reads `data/gallery.json` as it starts, so a wrong entry (a missing or too long field, a link that is not https, an id used twice) stops the Studio from opening for everyone, and a missing thumbnail leaves a broken picture. `pnpm build` notices none of these; `pnpm check` notices all of them.
5. Open a PR that says `Closes #<request>`, and merge it only when CI is green.

To take an entry down, delete it from `shared` and delete its thumbnail. A listed page is the student's own and can change after it was approved.
