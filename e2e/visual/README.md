# Visual review

Every pull request that can change how pages look gets a **Visual review**
section in its description: each page that changed, **before** (the PR's base)
and **after** (the branch), side by side, with a diff of the changed pixels.

## How it works

The `visual` and `visual-report` jobs in `.github/workflows/ci.yml`:

1. Checks whether the PR touched anything visual (`scripts/ci/visual.mjs`
   lists the paths: components, pages, styles, messages, `public/`,
   dependencies, the showcase seed and this harness). If not, it stops there.
2. Builds the branch, migrates a scratch database, onboards a throwaway user
   through the UI and fills it with the fictional showcase seed
   (`setup.ts`).
3. Builds the base (where the branch left its target branch) and photographs
   every page in `pages.ts`, at 1280×800 and 390×844, on a copy of that
   database (`visual.spec.ts`, `--update-snapshots=all`).
4. Photographs the branch the same way, on another copy, and compares.
5. Hands the images that differ to `visual-report`, which uploads them to the
   `ci-screenshots` branch (one folder per PR) and writes the section into the
   PR's description (`scripts/ci/visual-report.mjs`). `visual-cleanup.yml` removes a PR's
   images when it closes, and again if a late job adds some.

They are two jobs because the first runs the PR's code and its dependencies,
and the second holds a token that can write to the repository. The second
accepts only PNG files with the names it expects (`scripts/ci/visual-result.mjs`),
and reports nothing once the PR has a newer commit or is closed.

Both sides read the same data and the same clock, with motion reduced and
animations off, so a page that didn't change gives the same pixels. If
something on a page is live (a relative time, say), add `data-visual-mask` to
it and it is covered in both photographs.

A changed page doesn't fail the job: the images are the answer. The job
fails only when a side can't be built or photographed (the app's error
screen and a run that stopped halfway count as that); the traces are in the
job's `visual-review` artifact.

## Adding a page

Add it to `PAGES` in `pages.ts`, named in lowercase letters, digits and
dashes. If the base has no such page (it answers
404), the PR shows it as "new"; from then on it is compared.

## Notes

- The repository is public, so the screenshots are public. They only ever
  show the showcase seed's made-up data; never point the harness at a real
  database (it refuses a path without `scratch` in it).
- Only PRs from this repository get the review: a fork's token can't push the
  images or edit the PR.
- The branch's migrations must be additive: the base runs on the database the
  branch migrated.
