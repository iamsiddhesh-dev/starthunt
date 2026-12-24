// The button styles and icon sizes. On their own, so a server page can use them.

const BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border px-[18px] text-base leading-tight font-medium whitespace-nowrap transition active:scale-[.97] disabled:opacity-60";

// No text colour here: a button takes it from around it, so a screen can make one
// dim or red without the two classes fighting.
export const button = {
  /** One per screen. */
  main: `${BUTTON} border-seal bg-seal text-white`,
  outline: `${BUTTON} border-bone/28 hover:bg-raise`,
  quiet: `${BUTTON} border-transparent hover:bg-raise`,
  icon: "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition hover:bg-raise active:scale-[.97] disabled:opacity-40",
};

export const ICON = { size: 20, strokeWidth: 1.7 } as const;
export const SMALL_ICON = { size: 18, strokeWidth: 1.7 } as const;
