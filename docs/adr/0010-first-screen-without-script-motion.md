# 0010: the first screen is still art and CSS

2026-12-24.

## Context

People said the site felt slow. Measured on a phone profile with the CPU slowed
four times, the main thread was busy for 7.5 of 10 idle seconds. A function ran
on every frame to shift six layers with the pointer, about 176 grass blades and
30 petals each had their own animation, and the tiger was drawn twice.

## Choice

Draw the scene once, ahead of time, and move only what tells a story.

- Grass, rings and petals are still pictures made by `scripts/build-hero-art.mjs`.
- The tiger breathes with one CSS animation.
- The leap is measured once, at the tap, and handed to the browser as keyframes
  (the Web Animations API). There is no animation library.
- One layout per width, chosen by media queries, so the server sends the right
  one and nothing moves after load.

The other way was to keep the movement and thin it out: fewer blades, a lower
frame rate. That keeps the loop, and the loop was the problem.

## Consequences

- Lighthouse on a phone went from 34 to 82; the other figures are in
  `docs/NUMBERS.md`.
- Nothing follows the pointer. The grass and petals were still at first; the
  owner asked for them back after seeing it live. They move by `transform` alone,
  a few layers at a time, which the browser does off the main thread.
- Changing the art means running the script and committing its output.
