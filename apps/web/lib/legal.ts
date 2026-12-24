// The words of the privacy and terms pages. The privacy page is a promise: check a
// sentence against the code before changing either. The times it names are held
// by tests/legal.test.ts.
//
// "{email}" in a text becomes the contact address, "{privacy}" a link to the
// privacy page.

export type Block = string | { ul: string[] } | { dl: [string, string][] };

export interface LegalDoc {
  title: string;
  /** The day the page last changed. */
  date: string;
  lead: string;
  points: string[];
  sections: [string, Block[]][];
}

export const PRIVACY: LegalDoc = {
  title: "Privacy",
  date: "24 December 2026",
  lead: "startHunt reads your resume and your messages to find you jobs. This page says what is kept, who sees it, and how to delete it.",
  points: [
    "We don't sell your data, and there are no ads.",
    "AI services read your resume and messages to answer you. They are named below.",
    "You can delete everything yourself, at any time, from the account panel.",
  ],
  sections: [
    ["Who runs this", ['startHunt is made and run by one person, Siddhesh Kasat. "We" on this page means that person.']],
    [
      "What we keep",
      [
        {
          dl: [
            ["Your resume", "The file, its text, and what we read from it, such as skills and work history. A new resume replaces the old one."],
            ["Other things you add", "Your public GitHub profile, the text of a LinkedIn PDF, or a portfolio link, if you give them."],
            ["Your chats", "Your messages, the replies, the jobs we found, their scores, and the notes we drafted."],
            ["Your applications", "Jobs you marked as applied, with dates and notes."],
            ["Your Google details", "Your name, email address and photo, if you sign in. We never see your Google password."],
            ["Your own API key", "If you add one, it is stored encrypted. Only its last four characters are ever shown."],
            ["Daily counts", "How many messages and searches you used, for the daily limits."],
          ],
        },
      ],
    ],
    [
      "Who else sees it",
      [
        "We use these services to run startHunt. This is what each one gets.",
        {
          dl: [
            ["Supabase", "Holds the database, your resume file and sign-in, in Mumbai, India."],
            ["Vercel", "Runs the website. It also counts page views, without cookies."],
            ["Groq", "The AI that reads your resume and writes the replies. Groq says it does not train on this. It may keep a request for up to 30 days to look into faults or abuse."],
            ["Cloudflare", "Does the same work when Groq is busy. Cloudflare says it does not train on this."],
            ["Cohere", "Turns your skills, projects and work history into numbers, so they can be compared with jobs. We take out your name, email and phone number first. We are on Cohere's free plan, so Cohere may use this text to improve its models."],
            ["Google", "Handles sign-in. Gmail sends the daily email, if you turn it on."],
            ["GitHub", "Gets the username you give us, so we can read that public profile. Our daily jobs, such as sending the email, also run on GitHub's computers."],
            ["Klipy", "Some replies come with a gif. Klipy gets a few search words for it. Your browser loads the picture from Klipy, so Klipy can see your IP address."],
            ["Sentry", "Gets error reports, without your messages, resume or name."],
            ["Langfuse", "Gets the timing and size of each AI call, without any text."],
            ["PostHog", 'Counts a few steps, such as "search finished", without cookies, text or your account. It is off if your browser asks not to be tracked.'],
          ],
        },
        "Companies you apply to get nothing from us. You send your application yourself.",
      ],
    ],
    [
      "How long we keep it",
      [
        {
          ul: [
            "A past chat is deleted about 30 days after you start a new one, unless you open it again.",
            "Saved AI answers are deleted within about 90 days. So are the daily counts.",
            "Everything else stays until you delete it.",
          ],
        },
        "If you use startHunt without signing in, your data belongs to this browser. Delete it before you clear your cookies, because after that we can't tell which data is yours.",
      ],
    ],
    [
      "Cookies",
      [
        "We only use cookies that startHunt needs: one that remembers who you are, the ones that keep you signed in, one that remembers you have signed in before, and one that lasts only while you sign in, so your chat can move to your account. There are no ad or tracking cookies, so there is no cookie banner.",
        "Your browser also keeps a few small notes of its own, such as which chat to open again after you sign in. They are not sent to anyone.",
      ],
    ],
    [
      "Deleting your data",
      [
        'Open the account panel and choose "Delete my data". This removes your resume file, profile, chats, results, drafts, applications, API key and sign-in. It happens at once and can\'t be undone.',
        "Your Google account keeps its own list of apps you signed in to. You can remove startHunt there too.",
      ],
    ],
    ["Your choices", ["You can ask for a copy of your data, a correction, or a deletion. Write to {email}."]],
    ["Changes", ["When this page changes, the date at the top changes too."]],
  ],
};

export const TERMS: LegalDoc = {
  title: "Terms",
  date: "24 December 2026",
  lead: "These are the rules for using startHunt. By using it, you agree to them.",
  points: [],
  sections: [
    ["What startHunt is", ["A free tool that finds startup jobs, compares them with your resume, and drafts notes for you to send. It is run by one person, Siddhesh Kasat. It is not an employer or a recruitment agency, and no company pays to be shown."]],
    ["Who can use it", ["You must be 18 or older. Use your own resume, or one you have permission to use."]],
    ["Check the job yourself", ["Job posts are written by other people. They can be out of date, wrong or already closed. Read the post on the company's own page before you apply. Never pay anyone to get a job."]],
    ["Check what the AI writes", ["Scores are opinions, not promises, and a high score does not mean you will get an interview. Drafts can contain mistakes. You decide what to send, and you are responsible for what you send."]],
    ["What's yours stays yours", ["Your resume, messages and drafts belong to you. You let us store and process them only to run startHunt for you, as the {privacy} says."]],
    ["Fair use", ["There are daily limits so that everyone gets a turn. Don't try to get around them, copy the job database with a script, break into other accounts, or use startHunt for anything illegal. We may block anyone who does."]],
    ["No guarantee", ["startHunt is free and comes as it is. It can be slow, wrong or offline, and it may change or stop. As far as the law allows, we are not responsible for losses that come from using it."]],
    ["Leaving", ["You can stop at any time and delete your data from the account panel."]],
    ["Questions", ["Write to {email}."]],
  ],
};
