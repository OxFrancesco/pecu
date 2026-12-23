// Every sentence people read outside a generated app, in one place.
export const COPY = {
  site: {
    ask: "What do you need?",
    placeholder: "Split tonight's dinner bill between six of us",
    make: "Make it",
    ideas: [
      { label: "Split a bill", request: "Split our dinner bill. Everyone ticks what they had and sees what they owe." },
      { label: "Padel tournament", request: "Padel tournament for 8 of us. Random pairs each round, we enter the scores, and there's a live ranking." },
      { label: "Weekend trip", request: "Weekend trip with friends. Everyone claims what to bring, says who's driving and how many seats they have, and logs shared expenses to see who owes what." },
      { label: "Party playlist", request: "Party playlist. Everyone adds songs and votes, the top song moves to the front, and the host marks each one played." },
      { label: "New Year's Eve game", request: "New Year's Eve game. Everyone submits one secret thing they did in 2026, then we reveal them one by one, guess who wrote each, and keep score." }
    ],
    yours: "Yours",
    beingMade: "Making it",
    didNotWork: "Didn't work",
    share: "Share",
    edit: "Change",
    steps: { writing: "Writing it", testing: "Trying it out as two guests", fixing: "Fixing what didn't work" },
    shareEarly: "You can send the link now. It opens for everyone as soon as it's ready.",
    yourName: "Your name",
    join: "Join",
    failed: "Couldn't make this one. Try describing it another way.",
    failedGuest: "Couldn't make this one. Ask the person who sent the link to try again, or wait here for it to open.",
    sayItAgain: "What do you need?",
    tryAgain: "Try again",
    qr: "QR code to open this app",
    copy: "Copy link",
    copied: "Copied",
    whatChange: "What should change?",
    changePlaceholder: "Add a losers bracket",
    changeIt: "Change it",
    changeStatus: { working: "Working on it", done: "Done", failed: "Didn't work" },
    changing: "Updating this app",
    keepDay: "+1 day",
    keepWeek: "+1 week",
    delete: "Delete",
    deleteSure: "Delete for everyone",
    crashedOwner: "Something broke. Open Change and say what you were doing.",
    crashedGuest: "Something broke. Reload the page to carry on.",
    gone: "This one went poof.",
    notFound: "There's nothing here.",
    makeNew: "Make a new one"
  },
  text: {
    started: "On it. I'll send the link in about a minute.",
    changing: "Changing it now. Everyone keeps what they've added.",
    busy: "Still working on the last one. Send that again in a minute.",
    ready: (title: string, link: string) => `${title} is ready. Share this with everyone:\n${link}`,
    changed: (title: string) => `Done. ${title} updated for everyone.`,
    failed: "That didn't work. Try saying it another way.",
    onlyText: "I can only read text for now. Text me what you need."
  }
} as const
