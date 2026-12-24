# Lighthouse, and the budgets in CI

**What it does here.** `pnpm --filter web measure:web` opens the production build
in Chrome and prints the Lighthouse score, the largest paint, the layout shift,
what is downloaded, and how busy the main thread is while nothing is touched.
With `--check` it fails when a figure passes its budget
(`apps/web/scripts/web-budgets.json`). CI runs that on every pull request.

**Why our own script and not Lighthouse CI.** The figure that mattered most, work
done while idle, is not one Lighthouse reports. One script gives both, and the
same command is used on a laptop.

**Reading the numbers.** They are lab numbers: a simulated slow network and slow
processor, on one machine. They are good for "did this change make it worse" and
poor for "what does a visitor feel". So sizes have tight budgets, and times and
the score have loose ones, because CI machines differ from run to run.
