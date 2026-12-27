import { Avatar, Badge, Button, Card, Html, List, Me, Num, Page, People, Row, Schema, Section, Sheet, table, Top, UiSchema } from "pecu"

// One row per person per question, so everyone answers at the same time on their own phone.
const Answers = table("answers", { round: Schema.Number, questionId: Schema.String, choice: Schema.String, correct: Schema.Boolean })
// Which round of the quiz everyone is on. One row, put by key.
const Rounds = table("round", { round: Schema.Number })

type Question = { id: string; prompt: string; options: ReadonlyArray<string>; answer: string }

const QUESTIONS: ReadonlyArray<Question> = [
  { id: "q1", prompt: "Capital of Japan?", options: ["Kyoto", "Tokyo", "Osaka", "Sapporo"], answer: "Tokyo" },
  { id: "q2", prompt: "Capital of Australia?", options: ["Sydney", "Melbourne", "Canberra", "Perth"], answer: "Canberra" },
  { id: "q3", prompt: "Capital of Brazil?", options: ["Rio de Janeiro", "São Paulo", "Salvador", "Brasília"], answer: "Brasília" },
  { id: "q4", prompt: "Capital of Canada?", options: ["Ottawa", "Toronto", "Vancouver", "Montreal"], answer: "Ottawa" },
  { id: "q5", prompt: "Capital of Turkey?", options: ["Istanbul", "Ankara", "Izmir", "Antalya"], answer: "Ankara" },
  { id: "q6", prompt: "Capital of Switzerland?", options: ["Zurich", "Geneva", "Bern", "Basel"], answer: "Bern" },
  { id: "q7", prompt: "Capital of Morocco?", options: ["Casablanca", "Marrakech", "Fez", "Rabat"], answer: "Rabat" },
  { id: "q8", prompt: "Capital of New Zealand?", options: ["Wellington", "Auckland", "Christchurch", "Queenstown"], answer: "Wellington" }
]

const Msg = UiSchema.TaggedEnum({
  ChoseAnswer: { questionId: Schema.String, choice: Schema.String },
  ClickedAgain: {},
  ClickedReview: {},
  ClosedReview: {}
})

const roundOf = (rows: ReadonlyArray<{ round: number }>): number => {
  const row = rows[0]
  return row === undefined ? 1 : row.round
}

export default Html.component({
  name: "CapitalQuiz",
  model: Schema.Struct({ tappedKey: Schema.String, tappedChoice: Schema.String, reviewRound: Schema.Number }),
  message: Msg,
  queries: { answers: Answers.live, round: Rounds.live, me: Me.live, people: People.live }
}).make({
  init: () => ({ tappedKey: "", tappedChoice: "", reviewRound: 0 }),
  update: {
    ChoseAnswer: ($, { questionId, choice }) => {
      const round = roundOf(Rounds.rows($.queries.round))
      const key = round + "/" + questionId
      // The row is on its way: a second tap in the same moment does nothing.
      if ($.model.tappedKey === key) return $.model
      const question = QUESTIONS.find((q) => q.id === questionId)
      if (question === undefined) return $.model
      const me = Me.of($.queries.me)
      return $.evolve({ tappedKey: key, tappedChoice: choice }).run(
        Answers.put(round + "/" + questionId + "/" + me.id, {
          round,
          questionId,
          choice,
          correct: question.answer === choice
        })
      )
    },
    ClickedAgain: ($) => {
      const round = roundOf(Rounds.rows($.queries.round))
      return $.evolve({ tappedKey: "", tappedChoice: "", reviewRound: 0 }).run(Rounds.put("current", { round: round + 1 }))
    },
    ClickedReview: ($) => $.evolve({ reviewRound: roundOf(Rounds.rows($.queries.round)) }),
    ClosedReview: ($) => $.evolve({ reviewRound: 0 })
  },
  view: (h, model) => {
    const me = Me.of(h.queries.me)
    const people = People.of(h.queries.people)
    const answers = Answers.rows(h.queries.answers)
    const round = roundOf(Rounds.rows(h.queries.round))
    const total = QUESTIONS.length

    const inRound = answers.filter((answer) => answer.round === round)
    const mine = inRound.filter((answer) => answer.by === me.id)
    const answeredIds = new Set(mine.map((answer) => answer.questionId))
    const currentIndex = QUESTIONS.findIndex((question) => !answeredIds.has(question.id))
    const current = currentIndex === -1 ? undefined : QUESTIONS[currentIndex]
    const myCorrect = mine.filter((answer) => answer.correct).length

    const board = people
      .map((person) => {
        const theirs = inRound.filter((answer) => answer.by === person.id)
        return {
          id: person.id,
          name: person.name,
          correct: theirs.filter((answer) => answer.correct).length,
          answered: theirs.length
        }
      })
      .filter((entry) => entry.answered > 0)
      .sort((a, b) => b.correct - a.correct || b.answered - a.answered || a.name.localeCompare(b.name))

    const locked = current !== undefined && model.tappedKey === round + "/" + current.id

    return Page(h, {
      footer: current !== undefined ? undefined : [
        Button(h, { variant: "ghost", onPress: Msg.ClickedReview() }).children("Review answers"),
        Button(h, { onPress: Msg.ClickedAgain() }).children("Play again")
      ],
      children: [
        current !== undefined && Card(h, {
          children: [
            h.div.class("flex flex-col gap-1").children([
              h.span.class("text-xs text-muted-foreground font-mono tabular-nums").children("Question " + String(currentIndex + 1) + " of " + String(total)),
              h.span.class("text-xl font-semibold").children(current.prompt)
            ])
          ]
        }),
        current !== undefined && List(h, {
          label: "Answers",
          children: current.options.map((option) =>
            Row(h, {
              key: option,
              title: option,
              selected: locked && model.tappedChoice === option,
              onPress: locked ? undefined : Msg.ChoseAnswer({ questionId: current.id, choice: option })
            }))
        }),
        current === undefined && Top(h, {
          art: myCorrect === total ? "party popper" : "trophy",
          label: "correct",
          value: String(myCorrect) + " of " + String(total)
        }),
        current === undefined && Section(h, {
          title: "Scores",
          children: [
            List(h, {
              label: "Scores",
              children: board.map((entry) =>
                Row(h, {
                  key: entry.id,
                  title: entry.id === me.id ? "You" : entry.name,
                  detail: entry.answered < total ? String(entry.answered) + " of " + String(total) + " answered" : undefined,
                  leading: [Avatar(h, { name: entry.name })],
                  trailing: [Num(h, { value: String(entry.correct) + "/" + String(total) })]
                }))
            })
          ]
        }),
        current === undefined && Sheet(h, {
          open: model.reviewRound === round,
          title: "Your answers",
          onClose: Msg.ClosedReview(),
          children: [
            List(h, {
              label: "Your answers",
              children: QUESTIONS.map((question) => {
                const given = mine.find((answer) => answer.questionId === question.id)
                const right = given !== undefined && given.choice === question.answer
                return Row(h, {
                  key: question.id,
                  title: question.prompt,
                  detail: given === undefined
                    ? "Not answered"
                    : right
                      ? "You said " + given.choice
                      : "You said " + given.choice + ", it is " + question.answer,
                  trailing: given === undefined ? undefined : [Badge(h, { text: right ? "Right" : "Missed", tone: right ? "success" : "neutral" })]
                })
              })
            })
          ]
        })
      ]
    })
  }
})
