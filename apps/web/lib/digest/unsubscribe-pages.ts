// The unsubscribe pages: plain HTML with a form, so they work in any browser with
// no script. Their fonts are the system's; the app's own are not reachable here.

const css = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;overflow-x:hidden;background:#07070a;color:#edeae3;font:16px/1.5 'Segoe UI',Roboto,Helvetica,Arial,sans-serif;display:flex;flex-direction:column;position:relative}
header{padding:8px 20px;position:relative}
.logo{display:inline-flex;align-items:center;gap:9px;min-height:44px;color:inherit;text-decoration:none;font:700 20px Rockwell,'Roboto Slab',Georgia,serif}
main{position:relative;z-index:1;flex:1;display:flex;flex-direction:column;justify-content:flex-end;gap:16px;padding:0 20px 140px;max-width:560px}
.art{display:block;width:240px;max-width:70%;margin:auto auto 24px;opacity:.75}
h1{margin:0;font:800 34px/1.08 Rockwell,'Roboto Slab',Georgia,serif;letter-spacing:-.02em}
p{margin:0;color:#bbb8b0}
.row{display:flex;flex-direction:column;gap:8px;margin-top:8px}
.row>a,.row button{display:inline-flex;align-items:center;justify-content:center;min-height:52px;padding:0 24px;border:1px solid transparent;border-radius:12px;font:500 16px 'Segoe UI',Roboto,Helvetica,Arial,sans-serif;text-decoration:none;color:inherit;background:none;cursor:pointer}
.row .main{background:#c8372b;border-color:#c8372b;color:#fff}
.row>a:hover,.row button:hover{filter:brightness(1.15)}
:focus-visible{outline:2px solid #edeae3;outline-offset:2px}
.grass{position:absolute;left:0;bottom:0;width:100%;height:120px;object-fit:cover;object-position:50% 100%;opacity:.8;pointer-events:none}
@media (min-width:768px){
header{padding:16px 48px}
main{justify-content:center;gap:20px;padding:0 48px 120px 10vw;max-width:calc(10vw + 568px)}
.art{position:absolute;left:auto;right:calc(-100vw + 100% + 8vw);top:40%;width:min(36vw,520px);margin:0;transform:translateY(-50%)}
h1{font-size:48px}
.row{flex-direction:row;gap:12px}
.grass{height:190px}
}
/* The blossoms breathe and the grass sways, as on the app's own pages. */
.art{animation:bloom 6s ease-in-out infinite}
@keyframes bloom{50%{scale:1.07;rotate:4deg}}
.grass{transform-origin:50% 100%;animation:wind 6s ease-in-out infinite alternate}
@keyframes wind{from{transform:skewX(-2deg)}to{transform:skewX(2deg)}}
h1,p,.row{animation:rise .55s cubic-bezier(.2,.8,.2,1) backwards}
p{animation-delay:.08s}
.row{animation-delay:.16s}
@keyframes rise{from{opacity:0;transform:translateY(16px)}}
@media (prefers-reduced-motion:reduce){*{animation:none!important}}`;

const OPEN = '<a class="main" href="/chat">Open the chat</a>';

function page(heading: string, text: string, actions: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta name="color-scheme" content="dark"><title>Daily email · startHunt</title><link rel="icon" href="/favicon.ico"><style>${css}</style></head><body>` +
      `<header><a class="logo" href="/" aria-label="startHunt, start page"><img src="/seal.svg" alt="" width="24" height="24">startHunt</a></header>` +
      `<main><img class="art" src="/chat/blossoms.svg" alt=""><h1>${heading}</h1><p>${text}</p><div class="row">${actions}</div></main>` +
      `<picture><source media="(max-width: 767.98px)" srcset="/chat/edge-phone.svg"><img class="grass" src="/chat/edge-desktop.svg" alt=""></picture></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
  );
}

export const askPage = () =>
  page(
    "Stop the daily email?",
    "You won&#39;t get new jobs or follow-up reminders by email any more. Your account and chats stay as they are.",
    // A form with no action posts back to this same address, token and all.
    '<form method="post" style="display:contents"><button class="main" type="submit">Stop the email</button></form><a href="/chat">Keep it</a>',
  );

export const donePage = () =>
  page("Done, no more emails", "Changed your mind? Turn the daily email back on in the account panel.", OPEN);

export const badLinkPage = () =>
  page(
    "This link doesn&#39;t work",
    "Part of it may be missing. Try the link in your latest email, or sign in, open the account panel and turn off &quot;Daily email&quot;.",
    OPEN,
    400,
  );
