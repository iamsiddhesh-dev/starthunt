// How it works: one job hunt, told with pictures of the real app. A server page;
// Scenes.tsx is its only script, and it is complete without it.

import { button } from "@/components/buttons";
import PageLinks from "@/components/PageLinks";
import { Wordmark } from "@/components/Wordmark";
import { OPEN_ROLES } from "@/lib/open-roles";
import { Numeral, Petals, Puffs, Resume, Slash, TIGER, Trail, Water } from "./art";
import styles from "./how.module.css";
import Scenes from "./Scenes";
import { Phone, Stack } from "./Screens";

const WRAP = "mx-auto w-full px-5 lg:w-[calc(100%-128px)] lg:max-w-[1200px] lg:px-0";

const NOT = [
  ["I don't apply for you", "You apply on the company's own page. Nothing is sent in your name."],
  ["I don't know every job", "I read startup job boards and one remote-work site. Most big companies are missing."],
  ["I'm not always right", "I'm an AI. Read the job post before you apply, and the draft before you send it."],
];

function Cta() {
  return (
    <a href="/chat" className={`${button.main} min-h-14 rounded-2xl px-[26px] text-lg max-lg:w-full`}>
      <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d="m21.4 11.6-8.5 8.5a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5" />
      </svg>
      Show me your resume
    </a>
  );
}

/** The tiger that leaps onto the window. */
function Tiger({ className, style }: { className: string; style: React.CSSProperties }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute z-[3] ${className}`} style={style}>
      <div className={styles.lx}>
        <div className={styles.ly}>
          <div className={styles.lr}>
            <div className={styles.ls}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={TIGER} alt="" className={`${styles.breathe} block h-full w-full`} />
            </div>
          </div>
        </div>
      </div>
      <Puffs />
    </div>
  );
}

function Grass({ file, className }: { file: string; className: string }) {
  return (
    <div aria-hidden className={`pointer-events-none absolute inset-x-0 -bottom-px overflow-hidden ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`/how/${file}.svg`} alt="" loading="lazy" className="grass-wind absolute left-[-2%] h-full w-[104%] max-w-none object-cover object-bottom" />
    </div>
  );
}

function Step({ n, title, children }: { n: 1 | 2 | 3 | 4; title: string; children: string }) {
  return (
    <div className="flex flex-col items-start gap-3.5 lg:gap-[18px]">
      <div className="mb-2.5 lg:mb-[18px]">
        <Numeral n={n} />
      </div>
      <h2 data-in className="font-hunt text-[34px] leading-[1.08] font-extrabold tracking-tight text-balance lg:text-5xl" style={{ animationDelay: ".2s" }}>
        <span className="sr-only">Step {n}: </span>
        {title}
      </h2>
      <p data-in className="max-w-[40ch] text-base leading-relaxed text-pretty text-[#4b4945] lg:text-lg" style={{ animationDelay: ".28s" }}>
        {children}
      </p>
    </div>
  );
}

function Walk({ back }: { back?: boolean }) {
  return (
    <>
      <Trail
        className="max-lg:hidden"
        box={[1200, 230]}
        count={9}
        size={50}
        curve={back ? [[1050, 30], [780, 190], [560, 30], [340, 190]] : [[150, 30], [420, 190], [640, 30], [860, 190]]}
      />
      <Trail className="lg:hidden" box={[350, 150]} count={6} size={36} curve={[[310, 14], [230, 100], [160, 30], [80, 118]]} />
    </>
  );
}

const PANEL = "overflow-hidden rounded-[22px] border-[5px] border-ink bg-ink lg:rounded-[28px] lg:border-6";
const tilt = (deg: number) => ({ "--r": `${deg}deg` }) as React.CSSProperties;

export default function HowItWorks() {
  return (
    <div className="relative w-full overflow-x-clip bg-ink text-base leading-normal text-bone">
      <Scenes play={styles.play} wait={styles.wait} />

      {/* Plays by itself as the page opens, once. */}
      <section className={`${styles.play} relative flow-root`}>
        <Petals count={12} />
        <header className={`${WRAP} relative z-[4] flex h-[60px] items-center justify-between gap-9 lg:h-[88px]`}>
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
          <a href="/" aria-label="startHunt, start page" className="flex min-h-11 items-center">
            <Wordmark className="text-lg lg:text-xl" />
          </a>
          <nav aria-label="Main" className="hidden flex-1 gap-7 pl-3 lg:flex">
            <PageLinks current="How it works" />
          </nav>
          <a href="/chat" className={button.outline}>
            Open the chat
          </a>
        </header>

        <div className={`${WRAP} relative z-[4] flex flex-col items-start gap-4 pt-6 lg:gap-5 lg:pt-9`}>
          <h1 data-in className="max-w-[8.7em] font-hunt text-[44px] leading-[1.04] font-extrabold tracking-tight lg:text-[clamp(48px,5vw,72px)] lg:leading-[1.02]">
            I read the job posts, so you don&apos;t have to
          </h1>
          <p data-in className="text-base leading-relaxed text-pretty text-dim lg:max-w-[min(50ch,50vw)] lg:text-lg" style={{ animationDelay: ".1s" }}>
            I&apos;m a free job-search agent for early-stage startup roles. Show me your resume, and I&apos;ll tell you
            which jobs are worth applying to and what to say.
          </p>
          <div data-in className="flex w-full flex-col items-center gap-3 lg:flex-row lg:gap-5" style={{ animationDelay: ".18s" }}>
            <Cta />
            <span className="text-dim">No account needed</span>
          </div>
        </div>

        <div className={`${WRAP} relative z-[2] mt-[52px] -mb-[300px] max-lg:hidden`}>
          <div data-dev="" className={`${styles.hit} rounded-[26px] border border-bone/26 bg-panel p-2.5`}>
            <div className="overflow-hidden rounded-[18px]">
              <Stack
                names={["desktop-results", "desktop-job"]}
                alt="The chat on a laptop: six roles, and one job opened with the reasons it fits"
                width={1920}
                height={1200}
                sizes="(min-width: 1024px) min(1200px, 100vw), 1px"
                first={1.4}
                eager
              />
            </div>
          </div>
          <Tiger
            className="right-[-34px] h-[min(560px,39vw)] w-[min(560px,39vw)]"
            style={{ top: "calc(min(560px, 39vw) * -0.9)", "--from": "max(760px, 56vw)" } as React.CSSProperties}
          />
        </div>

        <div className="relative z-[2] mx-auto mt-[284px] -mb-[260px] w-[300px] lg:hidden">
          <div data-dev="" className={`${styles.hit} rounded-[46px] border border-[#3a383d] bg-ink p-[9px]`}>
            <div className="overflow-hidden rounded-[38px]">
              <Stack
                names={["phone-results", "phone-job"]}
                alt="The chat on a phone: a job opened, with the reasons it fits"
                width={780}
                height={1688}
                sizes="(min-width: 1024px) 1px, 300px"
                first={1.4}
                eager
              />
            </div>
          </div>
          <Tiger className="top-[-285px] left-[-6px] h-[316px] w-[316px]" style={{ "--from": "380px", "--up": "-24%" } as React.CSSProperties} />
        </div>
        <Grass file="grass-bone" className="z-[1] h-[90px] lg:h-[170px]" />
      </section>

      <div className="relative bg-bone pt-[340px] pb-[150px] text-ink lg:pt-[410px] lg:pb-[280px]">
        <div className={`${WRAP} flex flex-col gap-8 lg:gap-9`}>
          <section data-scene className="grid items-center gap-9 lg:grid-cols-2 lg:gap-20">
            <Step n={1} title="Show me your resume">
              Drop in a PDF, Word or text file. No resume at hand? I&apos;ll ask you a few questions instead. Then tell me
              what you want and where.
            </Step>
            <div className="relative flex justify-end pt-[132px] pr-1.5 pb-10 lg:pt-0 lg:pr-[60px] lg:pb-[70px]">
              <Water className="bottom-[-14px] left-[calc(100%-136px)] w-[400px] lg:bottom-0 lg:left-[calc(100%-228px)] lg:w-[640px]" />
              <Resume className="top-4 left-3.5 w-[230px] lg:top-[60px] lg:right-[270px] lg:left-auto lg:w-[200px] xl:right-[322px] xl:w-[280px]" />
              <Phone
                names={["phone-empty", "phone-reading", "phone-read", "phone-searching"]}
                alt="The chat on a phone: it read the resume, asked what role to look for, and started the search"
                className={`${styles.lift} relative w-[262px] outline-6 outline-bone lg:w-[280px] lg:outline-8 xl:w-[336px]`}
                style={tilt(5)}
              />
            </div>
          </section>
          <Walk />

          <section data-scene className="grid items-center gap-8 lg:grid-cols-[7fr_5fr] lg:gap-20">
            <div className="lg:order-2">
              <Step n={2} title="I find the roles that fit">
                I read the closest job posts properly and give each one a score and a plain reason. Jobs that want far
                more years than you have are left out.
              </Step>
            </div>
            <div className="flex flex-col gap-8 lg:gap-9">
              <div data-dev="" style={tilt(-3)} className={`${styles.lift} rounded-[30px] bg-ink px-[22px] pt-[26px] pb-[22px] max-lg:hidden`}>
                <Stack
                  names={["crop-searching", "crop-results"]}
                  alt="Six roles with a match score each. The best one says why it fits"
                  width={1424}
                  height={1266}
                  sizes="(min-width: 1024px) 660px, 1px"
                  first={1.8}
                />
              </div>
              <div className="flex justify-center lg:hidden">
                <Phone
                  names={["phone-searching", "phone-results"]}
                  alt="Six roles with a match score each. The best one says why it fits"
                  className="w-[318px]"
                  style={tilt(-3)}
                />
              </div>
              <div data-in className="flex flex-col gap-2 lg:flex-row lg:items-center lg:gap-7" style={{ animationDelay: ".3s" }}>
                <p data-count={OPEN_ROLES.count} className="text-[64px] leading-none font-medium tracking-tight tabular-nums lg:text-[88px]">
                  {OPEN_ROLES.count.toLocaleString("en-US")}
                </p>
                <p className="max-w-[34ch] leading-normal text-[#4b4945]">
                  open roles to compare you with, checked every day. Counted on {OPEN_ROLES.date}.
                </p>
              </div>
            </div>
          </section>
          <Walk back />

          <section data-scene className="grid items-center gap-8 lg:grid-cols-[5fr_7fr] lg:gap-[72px]">
            <Step n={3} title="You'll know what to say">
              Open a job and I show you what to lead with, and what you&apos;re missing. Then I draft the email or LinkedIn
              message from your resume. You change what you like and send it yourself.
            </Step>
            <div className="relative h-[620px] lg:h-[790px]">
              <div data-dev="" style={tilt(-4)} className={`${styles.lift} ${PANEL} absolute top-0 left-0 w-[min(262px,62%)] lg:w-[min(372px,60%)]`}>
                <Stack names={["crop-job"]} alt="A job opened: why it fits, what to lead with, and what is missing" width={880} height={1536} sizes="(min-width: 1024px) 372px, 262px" />
              </div>
              <div data-dev="second" style={tilt(5)} className={`${styles.lift} ${PANEL} absolute top-[164px] right-0 w-[min(262px,62%)] outline-6 outline-bone lg:top-[130px] lg:w-[min(372px,60%)] lg:outline-8`}>
                <Stack names={["crop-writing", "crop-draft"]} alt="A drafted email to the company, ready to copy" width={880} height={1536} sizes="(min-width: 1024px) 372px, 262px" first={1.9} />
              </div>
            </div>
          </section>
          <Walk />

          <section data-scene className="grid items-center gap-9 lg:grid-cols-[7fr_5fr] lg:gap-[72px]">
            <div className="lg:order-2">
              <Step n={4} title="I remember the follow-up">
                Mark a job as applied. When it&apos;s time to write again, I tell you, next to the new openings since your
                last visit. You can get the same by email.
              </Step>
            </div>
            <div className="relative flex justify-center pb-5 lg:h-[690px] lg:pb-0">
              <Water className="bottom-0 left-1/2 w-[380px] lg:bottom-5 lg:w-[720px] lg:max-w-full" />
              <Phone
                names={["phone-applied"]}
                alt="A job marked as applied"
                className={`${styles.lift} absolute top-0 left-10 w-[min(288px,46%)] max-lg:hidden`}
                style={tilt(-5)}
              />
              <Phone
                names={["phone-later"]}
                alt="A week later: 12 new openings and one follow-up due"
                data="second"
                className={`${styles.lift} absolute top-14 right-10 w-[min(288px,46%)] outline-8 outline-bone max-lg:hidden`}
                style={tilt(5)}
              />
              <Phone
                names={["phone-applied", "phone-later"]}
                alt="A week later: 12 new openings and one follow-up due"
                className="relative w-[260px] lg:hidden"
                style={tilt(-5)}
              />
            </div>
          </section>
          <p className="mt-4 text-sm text-[#4b4945] lg:mt-7">Screens from the app, with an example person and example companies.</p>
        </div>
        <Grass file="grass-ink" className="h-[100px] lg:h-[190px]" />
      </div>

      <div className="relative pt-16 lg:pt-[110px]">
        <div className={`${WRAP} flex flex-col gap-[88px] lg:gap-[140px]`}>
          <section data-scene>
            <h2 data-in className="mb-7 font-hunt text-[34px] leading-[1.08] font-extrabold tracking-tight lg:mb-11 lg:text-5xl">
              What I don&apos;t do
            </h2>
            <div className="grid gap-8 lg:grid-cols-3 lg:gap-14">
              {NOT.map(([title, note], i) => (
                <div key={title} data-in className="grid grid-cols-[44px_1fr] gap-[18px] lg:flex lg:flex-col lg:gap-3" style={{ animationDelay: `${0.1 + i * 0.1}s` }}>
                  <Slash />
                  <div>
                    <h3 className="mb-1 font-hunt text-xl leading-snug font-bold lg:mt-2.5 lg:mb-3 lg:text-2xl">{title}</h3>
                    <p className="leading-relaxed text-pretty text-dim">{note}</p>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section data-scene className="flex flex-col gap-[18px] lg:flex-row lg:items-center lg:gap-[88px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img data-dev="" src="/face.svg" alt="" loading="lazy" className="w-[170px] shrink-0 lg:w-[300px]" />
            <div className="flex flex-col items-start gap-5">
              <h2 data-in className="font-hunt text-[34px] leading-[1.08] font-extrabold tracking-tight text-balance lg:text-5xl">
                It&apos;s free. Start with your resume.
              </h2>
              <p data-in className="max-w-[52ch] leading-relaxed text-pretty text-dim lg:text-lg" style={{ animationDelay: ".08s" }}>
                Without an account you get 10 messages and 1 search a day. Sign in with Google for 50 messages and 10
                searches, and your chats on every device.
              </p>
              <div data-in className="max-lg:w-full" style={{ animationDelay: ".16s" }}>
                <Cta />
              </div>
            </div>
          </section>

          <footer className="relative z-10 flex flex-col gap-3.5 pb-[140px] lg:flex-row lg:items-center lg:justify-between lg:pb-[210px]">
            <Wordmark className="text-lg" />
            <nav aria-label="More" className="flex flex-wrap gap-x-[22px] lg:gap-x-7">
              <PageLinks current="How it works" more />
            </nav>
          </footer>
        </div>
        <picture className="grass-wind pointer-events-none absolute bottom-0 left-0 block h-[120px] w-full opacity-80 lg:h-[190px]">
          <source media="(max-width: 767.98px)" srcSet="/chat/edge-phone.svg" />
          <img src="/chat/edge-desktop.svg" alt="" loading="lazy" className="h-full w-full object-cover object-bottom" />
        </picture>
      </div>
    </div>
  );
}
