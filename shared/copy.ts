// Every sentence people read outside a generated app, in one place.
import type { MarkName } from "./marks"
import { EXTRA_CREDITS, EXTRA_PRICE, FREE_CREDITS, type PlanId, planOf } from "./plan"

/** Months of credits begin at the same moment for everyone, so the day is the one in UTC. */
const dayOf = (at: number) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }).format(at)
/** "2027-01-02 19:30" as people say it, on the clock it was written for. */
const momentOf = (when: string) => {
  const [day = "", time = ""] = when.split(" ")
  return `${new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(Date.parse(`${day}T00:00:00Z`))}, ${time}`
}
const many = (count: number) => count.toLocaleString("en")

export const COPY = {
  site: {
    ask: "What do you need?",
    placeholder: "Split tonight's dinner bill between six of us",
    make: "Make it",
    ideas: [
      { label: "Split a bill", art: "receipt", request: "Split our dinner bill. Everyone ticks what they had and sees what they owe." },
      { label: "Padel tournament", art: "tennis", request: "Padel tournament for 8 of us. Random pairs each round, we enter the scores, and there's a live ranking." },
      { label: "Weekend trip", art: "camping", request: "Weekend trip with friends. Everyone claims what to bring, says who's driving and how many seats they have, and logs shared expenses to see who owes what." },
      { label: "Party playlist", art: "mirror ball", request: "Party playlist. Everyone adds songs and votes, the top song moves to the front, and the host marks each one played." },
      { label: "New Year's Eve game", art: "fireworks", request: "New Year's Eve game. Everyone submits one secret thing they did in 2026, then we reveal them one by one, guess who wrote each, and keep score." },
      { label: "Who cooks when", art: "pot of food", request: "We're a few people in one house for a week. A calendar of dinners where everyone picks the night they cook and says what they're making." }
    ],
    ideasLabel: "Ideas",
    builtWith: "Built with",
    whatsapp: "Ask on WhatsApp",
    whatsappScan: "Scan with your phone",
    whatsappOpen: "Open WhatsApp here",
    yours: "Yours",
    beingMade: "Making it",
    didNotWork: "Didn't work",
    share: "Share",
    edit: "Change",
    steps: { writing: "Writing it", testing: "Testing it and fixing what breaks", fixing: "Fixing what didn't work" },
    waiting: "You can share it now. It opens for everyone as soon as it's ready.",
    waitingGuest: "It opens here as soon as it's ready.",
    ready: "It's ready. Type your name to open it.",
    readyGuest: "You're invited.",
    showCode: "Show QR code",
    showCard: "Show card",
    saveCard: "Save card",
    people: (names: ReadonlyArray<string>, count: number) =>
      count === 0 ? "" : count <= names.length ? names.join(", ") : `${names.join(", ")} and ${count - names.length} more`,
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
    keep: "Keep it",
    keptForGood: "No end date",
    letGo: "End in a week",
    guard: "Ask people to sign in",
    guardHint: "With a passkey or an email link",
    delete: "Hold to delete for everyone",
    /** For a screen reader, which can't hold: the first press asks for a second one. */
    deleteAgain: "Press again to delete for everyone",
    deleted48: (title: string) => `Deleted ${title}. 48 hours to bring it back.`,
    putBack: "Bring back",
    putBackOf: (title: string) => `Bring back ${title}`,
    bin: "Deleted",
    binTitle: "Deleted apps",
    binLeft: (hours: number) => hours < 1 ? "Under an hour left" : hours === 1 ? "1 hour left" : `${hours} hours left`,
    isBack: (title: string) => `${title} is back`,
    tooLate: "That app is gone for good.",
    /** While nothing can be built. */
    paused: "Pecu can't make new apps right now. Existing apps still work.",
    pausedChange: "Pecu can't change apps right now. This app still works.",
    settingsOf: (title: string) => `Settings for ${title}`,
    openSettings: (title: string) => `Open settings for ${title}`,
    moveEarlier: (title: string) => `Move ${title} earlier`,
    moveLater: (title: string) => `Move ${title} later`,
    moved: (title: string, position: number, total: number) => `Moved ${title} to ${position} of ${total}`,
    crashedOwner: "Something broke. Open Change and say what you were doing.",
    crashedGuest: "Something broke. Reload the page to carry on.",
    gone: "This app is gone.",
    notFound: "There's nothing here.",
    makeNew: "Make a new one"
  },
  landing: {
    home: "Pecu home",
    main: "Main",
    skip: "Skip to the app description",
    pricing: "Pricing",
    dashboard: "Dashboard",
    title: "Make an app for your group",
    lead: "Describe what you need.",
    leadMore: "Pecu writes it and tests it, then gives you a link.",
    share: {
      title: "Send the link",
      text: "Everyone opens the app in their browser. Tap an item on either screen and Convex updates the other.",
      screens: { mine: "Dinner bill on your screen", theirs: "Dinner bill on Alex's screen" },
      /** `heard`: the tap was on the other screen. Alex doesn't know who the visitor is. */
      note: (item: string, on: boolean, heard: boolean, by: "mine" | "theirs") => `${!heard ? "You" : by === "theirs" ? "Alex" : "Someone"} ${on ? "ticked" : "unticked"} ${item}`,
      took: (ms: number) => `Updated in ${ms} ms`,
      offline: "Couldn't reach Convex. Try again."
    },
    change: {
      title: "Change it as you go",
      text: "Tell Pecu what to change. Everyone keeps what they've already added.",
      // The rows after the last request are the ones before the first, so it can go round.
      steps: [
        { request: "Add a 10% tip and split it between us.", rows: [["Pizza", ""], ["Pasta", ""], ["Water", ""], ["Tip", "10%"]] },
        { request: "Add tiramisu to share.", rows: [["Pizza", ""], ["Pasta", ""], ["Water", ""], ["Tiramisu", "Shared"], ["Tip", "10%"]] },
        { request: "Alex paid for tiramisu and tip. Remove both.", rows: [["Pizza", ""], ["Pasta", ""], ["Water", ""]] }
      ] as ReadonlyArray<{ readonly request: string; readonly rows: ReadonlyArray<readonly [name: string, value: string]> }>,
      ticked: "Pizza",
      showsOne: "The dinner bill now includes a 10% tip. The group keeps its selections.",
      shows: "In a loop, Pecu adds a 10% tip to the dinner bill, adds shared tiramisu, then removes both after Alex pays for them. Pizza stays ticked the whole time."
    },
    bill: { title: "Dinner bill", items: ["Pizza", "Pasta", "Water"] },
    /** What apps can do outside themselves. Only that, and never which services Pecu does it with. */
    can: {
      title: "Works with your other apps",
      text: "Ask for them when you describe your app. Nothing happens in your accounts until you press the button.",
      list: [
        { mark: "googlecalendar", name: "Google Calendar", does: "Add the date, or find an evening when everyone is free." },
        { mark: "googlemaps", name: "Google Maps", does: "Search for a place and get directions." },
        { mark: "whatsapp", name: "WhatsApp or email", does: "Get a reminder when it's time." },
        { mark: "googledrive", name: "Google Drive", does: "Save everyone's photos as an album." },
        { mark: "googlesheets", name: "Google Sheets", does: "Turn it on in your app's settings to see what people add." },
        { mark: null, name: "Web pages", does: "Paste a link to a recipe and get its shopping list." }
      ] as ReadonlyArray<{ readonly mark: MarkName | null; readonly name: string; readonly does: string }>
    },
    keep: {
      title: "Keep 3 apps for free",
      text: "Your first 3 apps have no end date, with no plan.",
      paid: `Pecu deletes other apps after 7 days unless a plan keeps them. You get ${FREE_CREDITS} free credits a month to make and change apps.`,
      view: "Choose a plan",
      label: "Plans for keeping apps"
    },
    links: "Links",
    source: "Source on GitHub"
  },
  brandkit: {
    title: "Brand kit",
    sides: "Light or dark",
    light: "Light",
    dark: "Dark",
    all: "Download all",
    copy: "Copy",
    failed: "Failed",
    failedLong: "That couldn't be copied. Download it instead.",
    download: (name: string) => `Download ${name}`,
    alt: (name: string, scheme: "light" | "dark") => `${name}, ${scheme}`,
    logo: "Logo",
    banners: "Banners",
    posts: "Posts and previews",
    words: "Words",
    colours: "Colours",
    font: "Font",
    get: "Get it",
    getFont: (name: string) => `Get ${name} from Google Fonts`,
    colourNames: { paper: "Background", ink: "Text", quiet: "Quiet text", line: "Lines", turns: "Logo, folds", behind: "Logo, behind" },
    rules: [
      "Use the black logo on light backgrounds and the white logo on dark ones.",
      "Keep empty space around the logo, at least as wide as its letter u.",
      "Don't recolour, stretch or redraw the logo."
    ],
    /** To paste into a profile. The limits: 160 characters on X, 150 on Instagram, 80 on TikTok, 120 for a LinkedIn tagline. */
    texts: [
      { name: "Name", text: "Pecu" },
      { name: "Address", text: "https://pecu.app" },
      { name: "Tagline", text: "Describe an app and get a link" },
      { name: "X, Instagram and Bluesky bio", text: "Describe an app or game for your group. Pecu writes it, tests it and gives you a link. Everyone opens it in their browser." },
      { name: "TikTok bio", text: "Describe an app for your group. Pecu writes it, tests it and gives you a link." },
      { name: "LinkedIn tagline", text: "Describe an app or game for your group. Pecu writes it, tests it and gives you a link to share." },
      {
        name: "About, for LinkedIn and YouTube",
        text: [
          "Pecu makes apps and games for groups. You can ask for one that splits a dinner bill, runs a padel tournament or keeps track of who brings what on a weekend trip. Describe what you need. Pecu writes it, tests it and gives you a link or QR code.",
          "Everyone opens the app in their browser and joins with a passkey or an email link. You can also let people join with just a name. To change the app later, tell Pecu what should be different. Everyone keeps what they've already added.",
          "Your first 3 apps are free, with no end date.",
          "https://pecu.app"
        ].join("\n\n")
      }
    ]
  },
  dictation: {
    start: "Dictate",
    cancel: "Cancel",
    done: "Done",
    listening: "Listening",
    writing: "Writing it down",
    refused: "Allow microphone access in your browser settings, or type instead.",
    noMic: "No microphone was found on this device.",
    nothing: "No words came through. Try again or check your microphone.",
    failed: "Dictation didn't work. Try again or type instead.",
    tooMuch: "Slow down a little. Wait a bit to dictate, or type instead.",
    closed: "Dictation hit today's limit. You can still type."
  },
  signIn: {
    title: "Sign in",
    join: "Join with a passkey",
    withPasskey: "Continue with a passkey",
    useEmail: "Email me a link",
    havePasskey: "Use my passkey",
    usePasskey: "Use a passkey",
    email: "Your email",
    send: "Send the link",
    sent: (email: string) => `Check ${email} for your link.`,
    sameBrowser: "Open it in this browser within 10 minutes.",
    otherAddress: "Use another address",
    opening: "Signing you in",
    wentWrong: "That didn't go through. Try again.",
    stopped: "You closed the passkey window. Try again, or use an email link.",
    noPasskeys: "This browser can't use passkeys. Use an email link.",
    unknownPasskey: "That passkey isn't for Pecu. Try another one.",
    tooSlow: "That took too long. Try again.",
    badEmail: "That email address doesn't look right.",
    tooMany: (minutes: number) => `Too many tries. Wait ${minutes} min.`,
    oldLink: "This link expired, was already used, or opened in the wrong browser. Ask for a new one."
  },
  plan: {
    paused: "Pecu isn't selling new plans while it can't make apps. Existing plans stay as they are.",
    account: "Account",
    title: "Plan",
    settings: "Settings",
    freeName: "Free",
    used: (kept: number, included: number) => kept > included ? `${kept} kept, ${kept - included} extra` : `${kept} of ${included} apps kept`,
    usedEach: (kept: number) => kept === 1 ? "1 kept app" : `${kept} kept apps`,
    plansTitle: "Plans",
    billingTitle: "Billing",
    facesTitle: "Paper face",
    otherFaces: "Other faces",
    faceLabel: (at: number, total: number) => `Paper face ${at} of ${total}`,
    eachNote: "Starts from \"Keep it\" on an app beyond your 3 free ones.",
    back: "Back to dashboard",
    lateShort: "Payment failed",
    openAccount: "Open account",
    keepTitle: (title: string) => title === "" ? "Keep it" : `Keep ${title}`,
    options: "Available plans",
    names: { each: "Pay as you go", three: `Up to ${planOf("three").included} apps`, seven: `Up to ${planOf("seven").included} apps` } satisfies Record<PlanId, string>,
    prices: { each: planOf("each").price, three: planOf("three").price, seven: planOf("seven").price } satisfies Record<PlanId, string>,
    unit: "/month",
    unitEach: "/month per extra app",
    each: "No base fee. You pay only for apps beyond your 3 free ones. The plan ends by itself when you keep 3 or fewer.",
    extra: `Each extra app costs ${EXTRA_PRICE}/month and adds ${EXTRA_CREDITS} credits a month.`,
    switching: "Switch plans any time. Stripe settles the difference on your next bill.",
    pay: "Continue to checkout",
    total: (amount: string) => `${amount}/month`,
    summary: "Current plan summary",
    projected: (total: string, count: number) => `${total}/month ${count === 1 ? "for 1 kept app" : `for ${count} kept apps`}`,
    switchTo: (name: string) => `Switch to ${name}`,
    manage: "Manage billing",
    signOut: "Sign out",
    included: "Your plan includes this app. Your monthly total stays the same.",
    oneMore: (total: string) => `Keeping this app adds ${EXTRA_PRICE}/month. Your new total will be ${total}/month.`,
    keep: "Keep it",
    keepExtra: `Keep for ${EXTRA_PRICE}/month`,
    samePlan: (name: string) => `You are already on ${name}.`,
    free: "This app has an end date until you press \"Keep it\". Keeping it uses one of your 3 free places and costs nothing.",
    full: "Your 3 free places are taken. Choose a plan to keep this app, or let another go.",
    gift: (day: string, price: string) => `Your plan is free until ${day}. After that, it costs ${price}/month.`,
    card: "This change costs money, so open \"Manage billing\" to add a card first. Adding a card does not change your free plan.",
    usedMore: (name: string, resets: number) => `You have already used more credits this month than the ${name} plan includes. You can switch on ${dayOf(resets)}.`,
    fewer: "Up to 3 kept apps are free, so there is nothing to pay for. Open \"Manage billing\" to cancel your plan.",
    endsOn: (day: string) => `Your plan ends on ${day}. Your 3 oldest kept apps stay for free. Any others stay a week after that.`,
    appGone: "This app is gone. Nothing was charged.",
    notYours: "This app belongs to another account.",
    noPlan: "You no longer have a plan.",
    ending: "Your plan is set to end. Open \"Manage billing\" to renew it before you switch.",
    late: "Your last payment failed. Open \"Manage billing\" to update your card, or your plan will end.",
    lateBlocked: "Your last payment failed. Open \"Manage billing\" to fix it first.",
    busy: "Another change to your plan is still running. Try again in a moment."
  },
  credits: {
    left: (left: number, total: number) => `${many(left)} of ${many(total)} credits left`,
    month: (credits: number) => `${many(credits)} credits a month`,
    about: "Only making or changing an app uses credits, about 2 to 15 for a new app and 2 for a change. Credits reset on the 1st of each month.",
    out: (resets: number) => `You're out of credits until ${dayOf(resets)}. Existing apps still work.`,
    more: "See plans",
    last: "Pecu may need your last credits for what it's working on. Try again when it's done."
  },
  /** What apps can do outside themselves, and the accounts that takes. */
  connect: {
    title: "Connections",
    /** Google's own page says this name, so nobody should wonder whose it is. */
    through: "Google will ask about Composio, the service Pecu signs you in with.",
    connect: (name: string) => `Connect ${name}`,
    opening: (name: string) => `Opening ${name}`,
    remove: "Remove",
    removeOf: (name: string) => `Remove ${name}`,
    connected: "Connected",
    may: {
      googlecalendar: "This lets Pecu see and edit your events. It adds only what you agree to.",
      googledrive: "Pecu sees only the files it makes there."
    },
    isOn: (name: string) => `${name} is connected`,
    closeTab: "You can close this tab.",
    /** Said outside the app, so nobody wonders where their link goes. */
    reading: (site: string) => `Reading ${site}`,
    backToApp: "Back to the app",
    finishing: "Connecting",
    notDone: "That didn't connect. Try again from the app.",
    otherBrowser: "You started this in another browser. Press Connect there again.",
    signInFirst: "Sign in first",
    failed: "That didn't work. Try again.",
    lost: "Pecu lost access to that account. Connect it again.",
    off: "Pecu can't connect accounts right now.",
    tooMuch: "Pecu has reached today's limit for this. Try again tomorrow.",
    noLink: "That page couldn't be read. Try another link.",
    badLink: "That doesn't look like a link.",
    noPlaces: "Pecu can't search for places right now. Type the address instead.",
    badPhoto: "That photo couldn't be added. Try another one.",
    manyPhotos: "This app is full of photos. Remove some first.",
    noPhotos: "There are no photos to save.",
    calendar: { title: "Add to your calendar", button: "Add to Google Calendar", done: "Added to your calendar", allDay: "All day" },
    busy: { title: "Share when you're busy", button: "Share my busy times", note: "The app gets the times but not what they're for. Everyone in it may see them.", done: "Shared your busy times" },
    album: { title: "Save the album", button: "Save to Google Drive", photos: (count: number) => count === 1 ? "1 photo" : `${count} photos`, done: (saved: number, missed: number) => missed === 0 ? "Saved to Google Drive" : `Saved ${saved} photos. ${missed} didn't go through.`, open: "Open the folder" },
    place: { title: "How to get there", way: "Directions", map: "Open in Google Maps" },
    sheet: { title: "Fill a Google Sheet", row: "Google Sheet", button: "Make the sheet", note: "What people add shows up in it within a minute.", done: "The sheet is ready", open: "Open", openLong: "Open the sheet", stop: "Stop", start: "Set up", stopped: "Stopped", again: "Start again" }
  },
  remind: {
    title: "Get a reminder",
    chat: "Get it on WhatsApp",
    chatNote: "Send the message that's already typed.",
    email: "Your email",
    byEmail: "Email me",
    orEmail: "Use email instead",
    sent: (email: string) => `Open the link we sent to ${email} to turn it on.`,
    confirm: "Remind me",
    isSet: "Your reminder is set",
    past: "That time has already passed.",
    far: "Reminders go up to a year ahead.",
    many: "You have 20 reminders in this app already.",
    lapsed: "This reminder ran out. Set it again in the app.",
    noMail: "Pecu can't send that email right now. Try again later.",
    set: (text: string, when: string) => `Done. I'll remind you on ${momentOf(when)}: ${text}`,
    when: momentOf,
    proveMail: {
      subject: "Turn on your reminder",
      preview: "Open the link to say yes.",
      title: "Turn on your reminder",
      button: "See the reminder",
      note: "Someone typed this address into an app on Pecu to get one reminder. You decide on the next page.",
      copy: "If the button doesn't work, open this link:",
      footer: "If that wasn't you, ignore this email. Nothing else will come."
    },
    mail: (text: string, title: string) => ({
      subject: text,
      preview: title,
      title: text,
      button: `Open ${title}`,
      note: `You asked for this reminder in ${title}.`,
      copy: "If the button doesn't work, open this link:",
      footer: "This was the only email for this reminder. Pecu has already forgotten your address."
    })
  },
  mail: {
    subject: "Your sign-in link",
    preview: "Expires in 10 minutes. Use the browser you started in.",
    title: "Confirm it's you",
    button: "Continue to Pecu",
    note: "This link works once, for 10 minutes, and only in the browser where you asked for it.",
    copy: "If the button opened the wrong browser, copy this link into the right one:",
    footer: "If you didn't ask for this email, you can ignore it and nothing will happen."
  },
  text: {
    started: "On it. I'll send the link in 1 to 5 minutes.",
    changing: "Changing it now. Everyone keeps what they've added.",
    busy: "Still working on the last one. Send that again when it's done.",
    ready: (title: string, link: string) => `${title} is ready. Share this with everyone:\n${link}`,
    open: "Open",
    ideas: "Start with one of these:",
    readyNote: "To change something, tell me here.",
    changed: (title: string) => `Done. I updated ${title} for everyone.`,
    failed: "That didn't work. Try again or say it another way.",
    paused: "Pecu can't make or change apps right now. Existing apps still work as always.",
    onlyText: "I can only read text for now. Type what you need.",
    cantOpen: "I couldn't use that. Send a photo, a voice note or a text."
  }
} as const
