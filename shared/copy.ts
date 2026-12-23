// Every sentence people read outside a generated app, in one place.
export const COPY = {
  site: {
    ask: "What do you need?",
    placeholder: "Split tonight's dinner bill between six of us",
    make: "Make it",
    ideas: [
      { label: "Split a bill", request: "Split our dinner bill. Everyone ticks what they had and sees what they owe." },
      { label: "Padel tournament", request: "Padel tournament for 8 of us. Random pairs each round, we enter the scores, and there's a live ranking." },
      { label: "Weekend trip", request: "Weekend trip with friends: who brings what, who drives, and shared expenses with who owes who." },
      { label: "Party playlist", request: "Party playlist: everyone suggests songs and votes, and the top song plays next." },
      { label: "New Year's Eve game", request: "New Year's Eve game: everyone writes one secret thing they did in 2026, then we guess who wrote each one, with points." }
    ],
    yours: "Yours",
    beingMade: "Being made",
    didNotWork: "Didn't work",
    share: "Share",
    edit: "Change",
    steps: { writing: "Writing it", testing: "Trying it out with two people", fixing: "Fixing what didn't work" },
    shareEarly: "You can send the link now. It opens for everyone as soon as it's ready.",
    yourName: "Your name",
    join: "Join",
    failed: "This one didn't work out.",
    sayItAgain: "Say it another way",
    tryAgain: "Try again",
    qr: "Code that opens this app",
    copy: "Copy link",
    copied: "Copied",
    whatChange: "What should change?",
    changePlaceholder: "Add a losers bracket",
    changeIt: "Change it",
    changeStatus: { working: "Working on it", done: "Done", failed: "Didn't work" },
    changing: "Changing",
    keepDay: "+1 day",
    keepWeek: "+1 week",
    delete: "Delete",
    deleteSure: "Delete for everyone",
    crashedOwner: "Something broke. Say what you were doing and it gets fixed.",
    crashedGuest: "Something broke. Reload the page to carry on.",
    gone: "This one went poof.",
    notFound: "There's nothing here.",
    makeNew: "Make a new one"
  },
  text: {
    started: "On it. I'll send the link in about a minute.",
    changing: "Changing it now. Everyone keeps what they've added.",
    busy: "Still working on the last one. Give me a minute.",
    ready: (title: string, link: string) => `${title} is ready. Share this with everyone:\n${link}`,
    changed: (title: string) => `Done. ${title} just changed on everyone's phone.`,
    failed: "That one didn't work out. Try saying it another way.",
    onlyText: "I can only read text for now. Tell me what you need."
  }
} as const
